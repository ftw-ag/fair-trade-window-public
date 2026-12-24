/// Time-locked protocol configuration. The AdminCap is held by this shared
/// object, so direct config setters require the vault. Admin, treasury and
/// pause proposals wait for the configured delay before execution.
module settlement_v2::config_timelock;

use std::string::String;
use sui::clock::{Self, Clock};
use sui::event;
use sui::object::{Self, ID, UID};
use sui::table::{Self, Table};
use sui::transfer;
use sui::tx_context::{Self, TxContext};
use settlement_v2::config::{Self, AdminCap, ProtocolConfig};

const MIN_DELAY_MS: u64 = 48 * 60 * 60 * 1000;
const MAX_DELAY_MS: u64 = 30 * 24 * 60 * 60 * 1000;
const ENotAdmin: u64 = 1;
const EWrongConfig: u64 = 2;
const EDelayTooShort: u64 = 3;
const EDelayTooLong: u64 = 4;
const EUnknownProposal: u64 = 5;
const EAlreadyExecuted: u64 = 6;
const EAlreadyCancelled: u64 = 7;
const ENotReady: u64 = 8;
const EInvalidAction: u64 = 9;
const KIND_PAUSE: u8 = 0;
const KIND_TREASURY: u8 = 1;
const KIND_ADMIN: u8 = 2;

public struct ConfigProposal has copy, drop, store {
    proposer: address,
    kind: u8,
    paused: bool,
    address_value: address,
    description: String,
    created_ms: u64,
    execute_after_ms: u64,
    executed: bool,
    cancelled: bool,
}

public struct ConfigTimelock has key {
    id: UID,
    admin: address,
    config: ID,
    delay_ms: u64,
    next_id: u64,
    cap: AdminCap,
    proposals: Table<u64, ConfigProposal>,
}

public struct ConfigTimelockCreated has copy, drop { timelock: ID, config: ID, admin: address, delay_ms: u64 }
public struct ConfigProposalCreated has copy, drop { timelock: ID, proposal_id: u64, kind: u8, execute_after_ms: u64 }
public struct ConfigProposalExecuted has copy, drop { timelock: ID, proposal_id: u64, kind: u8 }

public fun create(cap: AdminCap, config: &ProtocolConfig, delay_ms: u64, ctx: &mut TxContext) {
    assert!(tx_context::sender(ctx) == config::admin_of(config), ENotAdmin);
    assert!(delay_ms >= MIN_DELAY_MS, EDelayTooShort);
    assert!(delay_ms <= MAX_DELAY_MS, EDelayTooLong);
    let config_id = object::id(config);
    let timelock = ConfigTimelock {
        id: object::new(ctx),
        admin: tx_context::sender(ctx),
        config: config_id,
        delay_ms,
        next_id: 1,
        cap,
        proposals: table::new<u64, ConfigProposal>(ctx),
    };
    let timelock_id = object::id(&timelock);
    event::emit(ConfigTimelockCreated { timelock: timelock_id, config: config_id, admin: tx_context::sender(ctx), delay_ms });
    transfer::share_object(timelock);
}

public fun propose_pause(
    timelock: &mut ConfigTimelock,
    config: &ProtocolConfig,
    paused: bool,
    description: String,
    clock: &Clock,
    ctx: &TxContext,
): u64 {
    add_proposal(timelock, config, KIND_PAUSE, paused, @0x0, description, clock, ctx)
}

public fun propose_treasury(
    timelock: &mut ConfigTimelock,
    config: &ProtocolConfig,
    treasury: address,
    description: String,
    clock: &Clock,
    ctx: &TxContext,
): u64 {
    assert!(treasury != @0x0, EInvalidAction);
    add_proposal(timelock, config, KIND_TREASURY, false, treasury, description, clock, ctx)
}

public fun propose_admin(
    timelock: &mut ConfigTimelock,
    config: &ProtocolConfig,
    new_admin: address,
    description: String,
    clock: &Clock,
    ctx: &TxContext,
): u64 {
    assert!(new_admin != @0x0, EInvalidAction);
    add_proposal(timelock, config, KIND_ADMIN, false, new_admin, description, clock, ctx)
}

fun add_proposal(
    timelock: &mut ConfigTimelock,
    config: &ProtocolConfig,
    kind: u8,
    paused: bool,
    address_value: address,
    description: String,
    clock: &Clock,
    ctx: &TxContext,
): u64 {
    assert!(tx_context::sender(ctx) == timelock.admin, ENotAdmin);
    assert!(tx_context::sender(ctx) == config::admin_of(config), ENotAdmin);
    assert!(object::id(config) == timelock.config, EWrongConfig);
    let id = timelock.next_id;
    timelock.next_id = id + 1;
    let now = clock::timestamp_ms(clock);
    let proposal = ConfigProposal {
        proposer: tx_context::sender(ctx),
        kind,
        paused,
        address_value,
        description,
        created_ms: now,
        execute_after_ms: now + timelock.delay_ms,
        executed: false,
        cancelled: false,
    };
    event::emit(ConfigProposalCreated { timelock: object::id(timelock), proposal_id: id, kind, execute_after_ms: proposal.execute_after_ms });
    table::add(&mut timelock.proposals, id, proposal);
    id
}

public fun cancel(timelock: &mut ConfigTimelock, proposal_id: u64, ctx: &TxContext) {
    assert!(tx_context::sender(ctx) == timelock.admin, ENotAdmin);
    assert!(table::contains(&timelock.proposals, proposal_id), EUnknownProposal);
    let proposal = table::borrow_mut(&mut timelock.proposals, proposal_id);
    assert!(!proposal.executed, EAlreadyExecuted);
    assert!(!proposal.cancelled, EAlreadyCancelled);
    proposal.cancelled = true;
}

public fun execute(
    timelock: &mut ConfigTimelock,
    config: &mut ProtocolConfig,
    proposal_id: u64,
    clock: &Clock,
    ctx: &TxContext,
) {
    assert!(tx_context::sender(ctx) == timelock.admin, ENotAdmin);
    assert!(tx_context::sender(ctx) == config::admin_of(config), ENotAdmin);
    assert!(object::id(config) == timelock.config, EWrongConfig);
    assert!(table::contains(&timelock.proposals, proposal_id), EUnknownProposal);
    let proposal = table::borrow_mut(&mut timelock.proposals, proposal_id);
    assert!(!proposal.executed, EAlreadyExecuted);
    assert!(!proposal.cancelled, EAlreadyCancelled);
    let now = clock::timestamp_ms(clock);
    assert!(now >= proposal.execute_after_ms, ENotReady);
    proposal.executed = true;
    let kind = proposal.kind;
    let paused = proposal.paused;
    let address_value = proposal.address_value;
    if (kind == KIND_PAUSE) {
        config::set_paused(&timelock.cap, config, paused, ctx);
    } else if (kind == KIND_TREASURY) {
        config::set_treasury(&timelock.cap, config, address_value, ctx);
    } else if (kind == KIND_ADMIN) {
        config::set_admin(&timelock.cap, config, address_value, ctx);
        timelock.admin = address_value;
    } else {
        abort EInvalidAction;
    };
    event::emit(ConfigProposalExecuted { timelock: object::id(timelock), proposal_id, kind });
}

public fun set_delay(timelock: &mut ConfigTimelock, delay_ms: u64, ctx: &TxContext) {
    assert!(tx_context::sender(ctx) == timelock.admin, ENotAdmin);
    assert!(delay_ms >= MIN_DELAY_MS, EDelayTooShort);
    assert!(delay_ms <= MAX_DELAY_MS, EDelayTooLong);
    timelock.delay_ms = delay_ms;
}

public fun set_admin(timelock: &mut ConfigTimelock, new_admin: address, ctx: &TxContext) {
    assert!(tx_context::sender(ctx) == timelock.admin, ENotAdmin);
    assert!(new_admin != @0x0, EInvalidAction);
    timelock.admin = new_admin;
}

public fun admin_of(timelock: &ConfigTimelock): address { timelock.admin }
public fun config_id(timelock: &ConfigTimelock): ID { timelock.config }
public fun delay_ms(timelock: &ConfigTimelock): u64 { timelock.delay_ms }
public fun proposal(timelock: &ConfigTimelock, proposal_id: u64): ConfigProposal {
    *table::borrow(&timelock.proposals, proposal_id)
}
