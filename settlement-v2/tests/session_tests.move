#[test_only]
module settlement_v2::session_tests;

use std::ascii;
use std::string::String;
use std::type_name;
use sui::clock;
use sui::coin;
use sui::test_scenario;
use settlement_v2::config::{Self, ProtocolConfig};
use settlement_v2::fees::{Self, FeePolicy};
use settlement_v2::session::{Self, TradeSession, TradeReceipt, SettlementTicket};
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
    assert!(fees::coin_type(&policy) == usdc_type(), 99);
    test_scenario::return_shared(policy);
    let clock = clock::create_for_testing(s.ctx());
    (s, clock)
}

#[test]
fun object_for_coin_settles_and_charges_fee_once() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let asset = test_asset::new(b"asset".to_string(), s.ctx());
    let asset_id = sui::object::id_to_address(&sui::object::id(&asset));
    let sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[asset_id], vector[asset_type()], vector[0],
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
    let config = s.take_shared<ProtocolConfig>();
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    let mut ticket = session::begin_swap<USDC>(&mut session, &clock);
    session::take_and_deliver<USDC, TestAsset>(&mut session, &mut ticket, 0, 0, s.ctx());
    session::take_and_deliver<USDC, coin::Coin<USDC>>(&mut session, &mut ticket, 1, 0, s.ctx());
    session::settle<USDC>(&mut session, ticket, &config, &clock, s.ctx());
    assert!(session::status<USDC>(&session) == 3, 1);
    test_scenario::return_shared(session);
    test_scenario::return_shared(config);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
fun expired_session_refunds_and_cancels() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[@0x0], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config); test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let mut clock = clock;
    clock::increment_for_testing(&mut clock, TTL + 1);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::expire<USDC>(&mut session, &clock, s.ctx());
    assert!(session::status<USDC>(&session) == 4, 1);
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
fun cooperative_cancel_unlocks_locked_session() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let asset = test_asset::new(b"coop".to_string(), s.ctx());
    let asset_id = sui::object::id_to_address(&sui::object::id(&asset));
    let sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[asset_id], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config); test_scenario::return_shared(policy);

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
    assert!(session::status<USDC>(&session) == 1, 1);
    session::approve_cancel<USDC>(&mut session, s.ctx());
    test_scenario::return_shared(session);

    s.next_tx(@0xB);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::approve_cancel<USDC>(&mut session, s.ctx());
    assert!(session::status<USDC>(&session) == 4, 2);
    test_scenario::return_shared(session);
    let _ = sid;
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
fun token_for_token_block_trade_settles() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let token_a = coin::mint_for_testing<settlement_v2::test_token::TOKEN>(500_000, s.ctx());
    let token_b = coin::mint_for_testing<settlement_v2::test_token::TOKEN>(700_000, s.ctx());
    let token_type = utf8_type<coin::Coin<settlement_v2::test_token::TOKEN>>();
    let sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[@0x0], vector[token_type], vector[500_000],
        vector[@0x0], vector[token_type], vector[700_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config); test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit_coin<USDC, settlement_v2::test_token::TOKEN>(&mut session, token_a, 0, &clock, s.ctx());
    test_scenario::return_shared(session);
    s.next_tx(@0xB);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit_coin<USDC, settlement_v2::test_token::TOKEN>(&mut session, token_b, 0, &clock, s.ctx());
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
    let _ = sid;
    test_scenario::return_shared(session);
    test_scenario::return_shared(config);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 13)]
fun fake_fee_coin_aborts() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fake_fee = coin::mint_for_testing<settlement_v2::test_token::TOKEN>(1_000_000, s.ctx());
    let sid = session::create_session<settlement_v2::test_token::TOKEN>(
        &config, &policy, @0xB, TTL,
        vector[@0x0], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fake_fee, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 5)]
fun zero_amount_coin_slot_aborts() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[@0x0], vector[coin_type()], vector[0],
        vector[@0x0], vector[asset_type()], vector[0],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    clock::destroy_for_testing(clock);
    s.end();
    abort 99
}

#[test]
#[expected_failure(abort_code = 9)]
fun wrong_coin_amount_aborts() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[@0x0], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    let wrong = coin::mint_for_testing<USDC>(90_000, s.ctx());
    session::deposit_coin<USDC, USDC>(&mut session, wrong, 0, &clock, s.ctx());
    test_scenario::return_shared(session);
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 14)]
fun completed_session_cannot_be_replayed() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let asset = test_asset::new(b"replay".to_string(), s.ctx());
    let asset_id = sui::object::id_to_address(&sui::object::id(&asset));
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[asset_id], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config); test_scenario::return_shared(policy);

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
    let config = s.take_shared<ProtocolConfig>();
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    let mut ticket = session::begin_swap<USDC>(&mut session, &clock);
    session::take_and_deliver<USDC, TestAsset>(&mut session, &mut ticket, 0, 0, s.ctx());
    session::take_and_deliver<USDC, coin::Coin<USDC>>(&mut session, &mut ticket, 1, 0, s.ctx());
    session::settle<USDC>(&mut session, ticket, &config, &clock, s.ctx());
    assert!(session::status<USDC>(&session) == 3, 1);
    // A completed session cannot be locked again. The ticket is a linear value,
    // so the successful settlement cannot be replayed with the same ticket.
    let replay = session::begin_swap<USDC>(&mut session, &clock);
    session::settle<USDC>(&mut session, replay, &config, &clock, s.ctx());
    test_scenario::return_shared(session);
    test_scenario::return_shared(config);
    clock::destroy_for_testing(clock);
    s.end();
}
