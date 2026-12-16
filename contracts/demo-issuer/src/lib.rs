//! Testnet only. Plays the part of the fund issuer so anyone can try the app:
//! it is the admin of the demo assets, approves whoever asks and hands out test
//! balances. A real issuer does this after checking the investor's identity.
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token::StellarAssetClient, Address, Env,
    Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyServedToday = 1,
    UnknownFund = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Grant {
    pub token: Address,
    pub amount: i128,
    /// Funds need the issuer's approval before anyone can hold them.
    pub needs_approval: bool,
}

#[contracttype]
enum Key {
    Grants,
    Served(Address),
}

const DAY: u32 = 17_280;

#[contract]
pub struct DemoIssuer;

#[contractimpl]
impl DemoIssuer {
    pub fn __constructor(env: Env, grants: Vec<Grant>) {
        env.storage().instance().set(&Key::Grants, &grants);
    }

    /// Approves `investor` for every demo fund and mints the test balances.
    pub fn onboard(env: Env, investor: Address) -> Result<(), Error> {
        investor.require_auth();
        let key = Key::Served(investor.clone());
        if env.storage().temporary().has(&key) {
            return Err(Error::AlreadyServedToday);
        }
        env.storage().temporary().set(&key, &true);
        env.storage().temporary().extend_ttl(&key, DAY, DAY);
        env.storage().instance().extend_ttl(60 * DAY, 120 * DAY);
        for grant in Self::grants(env.clone()).iter() {
            let token = StellarAssetClient::new(&env, &grant.token);
            if grant.needs_approval {
                token.set_authorized(&investor, &true);
            }
            token.mint(&investor, &grant.amount);
        }
        Ok(())
    }

    /// Lets an investor see what a freeze by the issuer does to their own
    /// account. Nobody can freeze anybody else.
    pub fn set_own_freeze(
        env: Env,
        investor: Address,
        fund: Address,
        frozen: bool,
    ) -> Result<(), Error> {
        investor.require_auth();
        if !Self::grants(env.clone())
            .iter()
            .any(|g| g.needs_approval && g.token == fund)
        {
            return Err(Error::UnknownFund);
        }
        StellarAssetClient::new(&env, &fund).set_authorized(&investor, &!frozen);
        Ok(())
    }

    pub fn grants(env: Env) -> Vec<Grant> {
        env.storage().instance().get(&Key::Grants).unwrap()
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{
        testutils::{Address as _, IssuerFlags},
        token::TokenClient,
        vec,
    };

    fn setup() -> (Env, DemoIssuerClient<'static>, Address, Address) {
        let env = Env::default();
        env.mock_all_auths();
        let fund = env.register_stellar_asset_contract_v2(Address::generate(&env));
        fund.issuer().set_flag(IssuerFlags::RequiredFlag);
        fund.issuer().set_flag(IssuerFlags::RevocableFlag);
        let cash = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let grants = vec![
            &env,
            Grant {
                token: cash.address(),
                amount: 500,
                needs_approval: false,
            },
            Grant {
                token: fund.address(),
                amount: 100,
                needs_approval: true,
            },
        ];
        let id = env.register(DemoIssuer, (grants,));
        StellarAssetClient::new(&env, &fund.address()).set_admin(&id);
        StellarAssetClient::new(&env, &cash.address()).set_admin(&id);
        let c = DemoIssuerClient::new(&env, &id);
        (env, c, fund.address(), cash.address())
    }

    #[test]
    fn approves_and_funds_once_a_day() {
        let (env, c, fund, cash) = setup();
        let me = Address::generate(&env);
        c.onboard(&me);
        assert!(StellarAssetClient::new(&env, &fund).authorized(&me));
        assert_eq!(TokenClient::new(&env, &fund).balance(&me), 100);
        assert_eq!(TokenClient::new(&env, &cash).balance(&me), 500);
        assert_eq!(c.try_onboard(&me), Err(Ok(Error::AlreadyServedToday)));
    }

    #[test]
    fn investors_can_only_freeze_themselves() {
        let (env, c, fund, cash) = setup();
        let me = Address::generate(&env);
        c.onboard(&me);
        c.set_own_freeze(&me, &fund, &true);
        assert_eq!(env.auths()[0].0, me);
        assert!(!StellarAssetClient::new(&env, &fund).authorized(&me));
        c.set_own_freeze(&me, &fund, &false);
        assert!(StellarAssetClient::new(&env, &fund).authorized(&me));
        // The dollar is not a fund, so it cannot be frozen through here.
        assert_eq!(
            c.try_set_own_freeze(&me, &cash, &true),
            Err(Ok(Error::UnknownFund))
        );
    }
}
