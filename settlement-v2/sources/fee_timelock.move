/// Time-locked fee administration. The FeeAdminCap is held by the shared
/// FeeTimelock, so the old direct fee setters cannot be called once the cap is
/// deposited. Fee changes must be proposed, wait at least 48 hours, and then be
/// executed by the policy admin.
module settlement_v2::fee_timelock;

use std::string::String;
use sui::clock::{Self, Clock};
use sui::event;
use sui::object::{Self, ID, UID};
use sui::table::{Self, Table};
use sui::transfer;
use sui::tx_context::{Self, TxContext};
use settlement_v2::fees::{Self, FeeAdminCap, FeePolicy, FeeRule};

const MIN_DELAY_MS: u64 = 48 * 60 * 60 * 1000;
const MAX_DELAY_MS: u64 = 30 * 24 * 60 * 60 * 1000;
const ENotAdmin: u64 = 1;
const EWrongPolicy: u64 = 2;
const EDelayTooShort: u64 = 3;
const EDelayTooLong: u64 = 4;
const EUnknownProposal: u64 = 5;
const EAlreadyExecuted: u64 = 6;
const EAlreadyCancelled: u64 = 7;
const ENotReady: u64 = 8;
const EInvalidAction: u64 = 9;
const KIND_DEFAULT: u8 = 0;
const KIND_OVERRIDE: u8 = 1;
const KIND_REMOVE: u8 = 2;
const KIND_COIN_TYPE: u8 = 3;

public struct FeeProposal has copy, drop, store {
    proposer: address,
    kind: u8,
    rule: FeeRule,
    key: String,
    coin_type: String,
    description: String,
    created_ms: u64,
    execute_after_ms: u64,
    executed: bool,
    cancelled: bool,
}

public struct FeeTimelock has key {
    id: UID,
    admin: address,
    policy: ID,
    delay_ms: u64,
    next_id: u64,
    cap: FeeAdminCap,
    proposals: Table<u64, FeeProposal>,
}

public struct TimelockCreated has copy, drop { timelock: ID, policy: ID, admin: address, delay_ms: u64 }
public struct FeeProposalCreated has copy, drop { timelock: ID, proposal_id: u64, kind: u8, execute_after_ms: u64 }
public struct FeeProposalCancelled has copy, drop { timelock: ID, proposal_id: u64 }
public struct FeeProposalExecuted has copy, drop { timelock: ID, proposal_id: u64, kind: u8 }

/// Deposit the FeeAdminCap into a shared timelock. Only the fee policy admin
/// can create it; the cap is no longer usable directly after this transaction.
public fun create(cap: FeeAdminCap, policy: &FeePolicy, delay_ms: u64, ctx: &mut TxContext) {
    assert!(tx_context::sender(ctx) == fees::admin_of(policy), ENotAdmin);
    assert!(fees::cap_policy(&cap) == object::id(policy), EWrongPolicy);
    assert!(delay_ms >= MIN_DELAY_MS, EDelayTooShort);
    assert!(delay_ms <= MAX_DELAY_MS, EDelayTooLong);
    let policy_id = object::id(policy);
    let timelock = FeeTimelock {
        id: object::new(ctx),
        admin: tx_context::sender(ctx),
        policy: policy_id,
        delay_ms,
        next_id: 1,
        cap,
        proposals: table::new<u64, FeeProposal>(ctx),
    };
    let timelock_id = object::id(&timelock);
    event::emit(TimelockCreated { timelock: timelock_id, policy: policy_id, admin: tx_context::sender(ctx), delay_ms });
    transfer::share_object(timelock);
}

public fun propose_default(
    timelock: &mut FeeTimelock,
    policy: &FeePolicy,
    rule: FeeRule,
    description: String,
    clock: &Clock,
    ctx: &TxContext,
): u64 {
    add_proposal(timelock, policy, KIND_DEFAULT, rule, b"".to_string(), b"".to_string(), description, clock, ctx)
}

public fun propose_override(
    timelock: &mut FeeTimelock,
    policy: &FeePolicy,
    key: String,
    rule: FeeRule,
    description: String,
    clock: &Clock,
    ctx: &TxContext,
): u64 {
    assert!(!std::string::is_empty(&key), EInvalidAction);
    add_proposal(timelock, policy, KIND_OVERRIDE, rule, key, b"".to_string(), description, clock, ctx)
}

public fun propose_remove_override(
    timelock: &mut FeeTimelock,
    policy: &FeePolicy,
    key: String,
    description: String,
    clock: &Clock,
    ctx: &TxContext,
): u64 {
    assert!(!std::string::is_empty(&key), EInvalidAction);
    add_proposal(timelock, policy, KIND_REMOVE, fees::new_rule(0, 0, 0, 0, false), key, b"".to_string(), description, clock, ctx)
}

public fun propose_coin_type(
    timelock: &mut FeeTimelock,
    policy: &FeePolicy,
    coin_type: String,
    description: String,
    clock: &Clock,
    ctx: &TxContext,
): u64 {
    assert!(!std::string::is_empty(&coin_type), EInvalidAction);
    add_proposal(timelock, policy, KIND_COIN_TYPE, fees::new_rule(0, 0, 0, 0, false), b"".to_string(), coin_type, description, clock, ctx)
}

fun add_proposal(
    timelock: &mut FeeTimelock,
    policy: &FeePolicy,
    kind: u8,
    rule: FeeRule,
    key: String,
    coin_type: String,
    description: String,
    clock: &Clock,
    ctx: &TxContext,
): u64 {
    assert!(tx_context::sender(ctx) == fees::admin_of(policy), ENotAdmin);
    assert!(object::id(policy) == timelock.policy, EWrongPolicy);
    let id = timelock.next_id;
    timelock.next_id = id + 1;
    let now = clock::timestamp_ms(clock);
    let proposal = FeeProposal {
        proposer: tx_context::sender(ctx),
        kind,
        rule,
        key,
        coin_type,
        description,
        created_ms: now,
        execute_after_ms: now + timelock.delay_ms,
        executed: false,
        cancelled: false,
    };
    event::emit(FeeProposalCreated { timelock: object::id(timelock), proposal_id: id, kind, execute_after_ms: proposal.execute_after_ms });
    table::add(&mut timelock.proposals, id, proposal);
    id
}

public fun cancel(timelock: &mut FeeTimelock, proposal_id: u64, ctx: &TxContext) {
    assert!(tx_context::sender(ctx) == timelock.admin, ENotAdmin);
    assert!(table::contains(&timelock.proposals, proposal_id), EUnknownProposal);
    let proposal = table::borrow_mut(&mut timelock.proposals, proposal_id);
    assert!(!proposal.executed, EAlreadyExecuted);
    assert!(!proposal.cancelled, EAlreadyCancelled);
    proposal.cancelled = true;
    event::emit(FeeProposalCancelled { timelock: object::id(timelock), proposal_id });
}

/// Apply a matured fee proposal. The stored FeeAdminCap is passed to the
/// existing fee setters; the caller must be the policy admin, as those setters
/// require.
public fun execute(
    timelock: &mut FeeTimelock,
    policy: &mut FeePolicy,
    proposal_id: u64,
    clock: &Clock,
    ctx: &TxContext,
) {
    assert!(tx_context::sender(ctx) == fees::admin_of(policy), ENotAdmin);
    assert!(object::id(policy) == timelock.policy, EWrongPolicy);
    assert!(table::contains(&timelock.proposals, proposal_id), EUnknownProposal);
    let proposal = table::borrow_mut(&mut timelock.proposals, proposal_id);
    assert!(!proposal.executed, EAlreadyExecuted);
    assert!(!proposal.cancelled, EAlreadyCancelled);
    let now = clock::timestamp_ms(clock);
    assert!(now >= proposal.execute_after_ms, ENotReady);
    proposal.executed = true;
    let kind = proposal.kind;
    let rule = proposal.rule;
    let key = proposal.key;
    let coin_type = proposal.coin_type;
    if (kind == KIND_DEFAULT) {
        fees::set_default(&timelock.cap, policy, rule, ctx);
    } else if (kind == KIND_OVERRIDE) {
        fees::set_override(&timelock.cap, policy, key, rule, ctx);
    } else if (kind == KIND_REMOVE) {
        fees::remove_override(&timelock.cap, policy, key, ctx);
    } else if (kind == KIND_COIN_TYPE) {
        fees::set_coin_type(&timelock.cap, policy, coin_type, ctx);
    } else {
        abort EInvalidAction;
    };
    event::emit(FeeProposalExecuted { timelock: object::id(timelock), proposal_id, kind });
}

public fun set_delay(timelock: &mut FeeTimelock, delay_ms: u64, ctx: &TxContext) {
    assert!(tx_context::sender(ctx) == timelock.admin, ENotAdmin);
    assert!(delay_ms >= MIN_DELAY_MS, EDelayTooShort);
    assert!(delay_ms <= MAX_DELAY_MS, EDelayTooLong);
    timelock.delay_ms = delay_ms;
}

/// Rotate the timelock operator. The policy admin remains the authority that
/// can propose and execute fee changes; this field only controls delay/cancel.
public fun set_admin(timelock: &mut FeeTimelock, new_admin: address, ctx: &TxContext) {
    assert!(tx_context::sender(ctx) == timelock.admin, ENotAdmin);
    assert!(new_admin != @0x0, 10);
    timelock.admin = new_admin;
}

public fun admin_of(timelock: &FeeTimelock): address { timelock.admin }
public fun policy_id(timelock: &FeeTimelock): ID { timelock.policy }
public fun delay_ms(timelock: &FeeTimelock): u64 { timelock.delay_ms }
public fun min_delay_ms(): u64 { MIN_DELAY_MS }
public fun proposal(timelock: &FeeTimelock, proposal_id: u64): FeeProposal {
    *table::borrow(&timelock.proposals, proposal_id)
}
public fun executed(proposal: &FeeProposal): bool { proposal.executed }
public fun cancelled(proposal: &FeeProposal): bool { proposal.cancelled }
public fun execute_after_ms(proposal: &FeeProposal): u64 { proposal.execute_after_ms }
