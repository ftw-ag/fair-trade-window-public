#[test_only]
module settlement_v2::invariant_tests;

use std::ascii;
use std::string::String;
use std::type_name;
use sui::clock;
use sui::coin;
use sui::test_scenario;
use settlement_v2::config::{Self, AdminCap, ProtocolConfig};
use settlement_v2::fees::{Self, FeeAdminCap, FeePolicy};
use settlement_v2::session::{Self, TradeSession};
use settlement_v2::test_asset::{Self, TestAsset};
use settlement_v2::usdc::USDC;

const TTL: u64 = 3_600_000;

fun utf8_type<T>(): String {
    std::string::utf8(ascii::into_bytes(type_name::with_defining_ids<T>().into_string()))
}
fun asset_type(): String { utf8_type<TestAsset>() }
fun usdc_type(): String { utf8_type<USDC>() }
fun coin_type(): String { utf8_type<coin::Coin<USDC>>() }

fun setup(): (test_scenario::Scenario, clock::Clock) {
    let mut s = test_scenario::begin(@0xA);
    config::init_for_testing(s.ctx());
    fees::init_for_testing(s.ctx());
    s.next_tx(@0xA);
    let mut policy = s.take_shared<FeePolicy>();
    fees::set_coin_type_for_testing(&mut policy, usdc_type());
    test_scenario::return_shared(policy);
    let clock = clock::create_for_testing(s.ctx());
    (s, clock)
}

/// A fee above 1 USDC is valid on-chain; the old client buffer was the limit.
#[test]
fun fee_above_one_usdc_is_contract_valid() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let cap = s.take_from_sender<FeeAdminCap>();
    let config = s.take_shared<ProtocolConfig>();
    let mut policy = s.take_shared<FeePolicy>();
    fees::set_default(&cap, &mut policy, fees::new_rule(0, 0, 1_500_000, 0, true), s.ctx());
    s.return_to_sender(cap);
    let fee_coin = coin::mint_for_testing<USDC>(1_500_000, s.ctx());
    let sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[@0x0], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    let _ = sid;
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let session = s.take_shared<TradeSession<USDC>>();
    assert!(session::fee_amount<USDC>(&session) == 1_500_000, 1);
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

/// Once one side approves cancel, the other can still settle. This is the
/// current semantics and an audited consent/UX issue, not a fund-loss path.
#[test]
fun settle_wins_after_one_cancel_approval() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let asset = test_asset::new(b"x".to_string(), s.ctx());
    let id = sui::object::id_to_address(&sui::object::id(&asset));
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[id], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);

    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit<USDC, TestAsset>(&mut session, asset, &clock, s.ctx());
    test_scenario::return_shared(session);
    s.next_tx(@0xB);
    let taker_coin = coin::mint_for_testing<USDC>(100_000, s.ctx());
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit_coin<USDC, USDC>(&mut session, taker_coin, 0, &clock, s.ctx());
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    test_scenario::return_shared(session);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    session::approve_cancel<USDC>(&mut session, s.ctx());
    assert!(session::status<USDC>(&session) == 1, 1);
    test_scenario::return_shared(session);

    s.next_tx(@0xB);
    let config = s.take_shared<ProtocolConfig>();
    let mut session = s.take_shared<TradeSession<USDC>>();
    let mut ticket = session::begin_swap<USDC>(&mut session, &clock);
    session::take_and_deliver<USDC, TestAsset>(&mut session, &mut ticket, 0, 0, s.ctx());
    session::take_and_deliver<USDC, coin::Coin<USDC>>(&mut session, &mut ticket, 1, 0, s.ctx());
    session::settle<USDC>(&mut session, ticket, &config, &clock, s.ctx());
    assert!(session::status<USDC>(&session) == 3, 2);
    test_scenario::return_shared(config);
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
fun nine_item_basket_is_accepted() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let ids = vector[@0x0, @0x0, @0x0, @0x0, @0x0, @0x0, @0x0, @0x0, @0x0];
    let types = vector[asset_type(), asset_type(), asset_type(), asset_type(), asset_type(), asset_type(), asset_type(), asset_type(), asset_type()];
    let amounts = vector[0, 0, 0, 0, 0, 0, 0, 0, 0];
    session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        ids, types, amounts,
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 3)]
fun ten_item_basket_is_rejected() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let ids = vector[@0x0, @0x0, @0x0, @0x0, @0x0, @0x0, @0x0, @0x0, @0x0, @0x0];
    let types = vector[asset_type(), asset_type(), asset_type(), asset_type(), asset_type(), asset_type(), asset_type(), asset_type(), asset_type(), asset_type()];
    let amounts = vector[0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        ids, types, amounts,
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 8)]
fun wrong_object_type_at_deposit_rejected() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let coin = coin::mint_for_testing<USDC>(100_000, s.ctx());
    let id = sui::object::id_to_address(&sui::object::id(&coin));
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[id], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit<USDC, coin::Coin<USDC>>(&mut session, coin, &clock, s.ctx());
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 2)]
fun wrong_type_withdraw_rejected() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let asset = test_asset::new(b"x".to_string(), s.ctx());
    let id = sui::object::id_to_address(&sui::object::id(&asset));
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[id], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit<USDC, TestAsset>(&mut session, asset, &clock, s.ctx());
    session::withdraw<USDC, coin::Coin<USDC>>(&mut session, 0, s.ctx());
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 1)]
fun paused_config_rejects_new_sessions() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let cap = s.take_from_sender<AdminCap>();
    let mut config = s.take_shared<ProtocolConfig>();
    config::set_paused(&cap, &mut config, true, s.ctx());
    s.return_to_sender(cap);
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[@0x0], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
fun cancel_then_withdraw_returns_object() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let asset = test_asset::new(b"x".to_string(), s.ctx());
    let id = sui::object::id_to_address(&sui::object::id(&asset));
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[id], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit<USDC, TestAsset>(&mut session, asset, &clock, s.ctx());
    session::cancel<USDC>(&mut session, s.ctx());
    assert!(session::status<USDC>(&session) == 4, 1);
    session::withdraw<USDC, TestAsset>(&mut session, 0, s.ctx());
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

/// Randomized lifecycle: exact token amounts, either deposit order, settle.
#[random_test]
fun random_token_lifecycle(a_amount: u64, b_amount: u64, deposit_order: u64) {
    let a_amount = a_amount % 10_000_000 + 1;
    let b_amount = b_amount % 10_000_000 + 1;
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let token_type = utf8_type<coin::Coin<settlement_v2::test_token::TOKEN>>();
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[@0x0], vector[token_type], vector[a_amount],
        vector[@0x0], vector[token_type], vector[b_amount],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);

    let a_coin = coin::mint_for_testing<settlement_v2::test_token::TOKEN>(a_amount, s.ctx());
    let b_coin = coin::mint_for_testing<settlement_v2::test_token::TOKEN>(b_amount, s.ctx());
    let first_is_a = deposit_order % 2 == 0;
    if (first_is_a) {
        s.next_tx(@0xA);
        let mut session = s.take_shared<TradeSession<USDC>>();
        session::deposit_coin<USDC, settlement_v2::test_token::TOKEN>(&mut session, a_coin, 0, &clock, s.ctx());
        test_scenario::return_shared(session);
        s.next_tx(@0xB);
        let mut session = s.take_shared<TradeSession<USDC>>();
        session::deposit_coin<USDC, settlement_v2::test_token::TOKEN>(&mut session, b_coin, 0, &clock, s.ctx());
        session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
        test_scenario::return_shared(session);
        s.next_tx(@0xA);
        let mut session = s.take_shared<TradeSession<USDC>>();
        session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
        let mut ticket = session::begin_swap<USDC>(&mut session, &clock);
        session::take_and_deliver<USDC, coin::Coin<settlement_v2::test_token::TOKEN>>(&mut session, &mut ticket, 0, 0, s.ctx());
        session::take_and_deliver<USDC, coin::Coin<settlement_v2::test_token::TOKEN>>(&mut session, &mut ticket, 1, 0, s.ctx());
        let config = s.take_shared<ProtocolConfig>();
        session::settle<USDC>(&mut session, ticket, &config, &clock, s.ctx());
        assert!(session::status<USDC>(&session) == 3, 1);
        test_scenario::return_shared(config);
        test_scenario::return_shared(session);
    } else {
        s.next_tx(@0xB);
        let mut session = s.take_shared<TradeSession<USDC>>();
        session::deposit_coin<USDC, settlement_v2::test_token::TOKEN>(&mut session, b_coin, 0, &clock, s.ctx());
        session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
        test_scenario::return_shared(session);
        s.next_tx(@0xA);
        let mut session = s.take_shared<TradeSession<USDC>>();
        session::deposit_coin<USDC, settlement_v2::test_token::TOKEN>(&mut session, a_coin, 0, &clock, s.ctx());
        session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
        let mut ticket = session::begin_swap<USDC>(&mut session, &clock);
        session::take_and_deliver<USDC, coin::Coin<settlement_v2::test_token::TOKEN>>(&mut session, &mut ticket, 0, 0, s.ctx());
        session::take_and_deliver<USDC, coin::Coin<settlement_v2::test_token::TOKEN>>(&mut session, &mut ticket, 1, 0, s.ctx());
        let config = s.take_shared<ProtocolConfig>();
        session::settle<USDC>(&mut session, ticket, &config, &clock, s.ctx());
        assert!(session::status<USDC>(&session) == 3, 2);
        test_scenario::return_shared(config);
        test_scenario::return_shared(session);
    };
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
fun late_deposit_does_not_unready_counterparty() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let asset = test_asset::new(b"x".to_string(), s.ctx());
    let id = sui::object::id_to_address(&sui::object::id(&asset));
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[id], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);

    // Guest deposits and marks ready first.
    s.next_tx(@0xB);
    let taker_coin = coin::mint_for_testing<USDC>(100_000, s.ctx());
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit_coin<USDC, USDC>(&mut session, taker_coin, 0, &clock, s.ctx());
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    test_scenario::return_shared(session);

    // Host deposits later; this must not clear the guest's readiness.
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit<USDC, TestAsset>(&mut session, asset, &clock, s.ctx());
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    assert!(session::status<USDC>(&session) == 1, 1);
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

/// Randomized terminal path: cancel before deadline or expire after it.
#[random_test]
fun random_terminal_path(mode: u64, ttl: u64) {
    let (mut s, mut clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let ttl = ttl % 86_400_000 + 1;
    let sid = session::create_session<USDC>(
        &config, &policy, @0xB, ttl,
        vector[@0x0], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    let _ = sid;
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    if (mode % 2 == 0) {
        session::cancel<USDC>(&mut session, s.ctx());
    } else {
        clock::increment_for_testing(&mut clock, ttl + 1);
        session::expire<USDC>(&mut session, &clock, s.ctx());
    };
    assert!(session::status<USDC>(&session) == 4, 1);
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}
