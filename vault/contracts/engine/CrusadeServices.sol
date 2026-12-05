// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {EngineAdmin, SafeTx} from "./EngineBase.sol";

interface ICrusadeTithePay {
    function pay(uint8 source, uint256 amount, bytes32 ref) external;
}

/// @title CrusadeServices: fixed-price x402 calls and 30-day subscriptions, paid in the quote token (USDG).
/// @notice Every payment is forwarded in the same transaction to CrusadeTithe, tagged X402 or Subscription, so the
///         contract never holds revenue. A non-zero `ref` (e.g. an x402 request hash) can be used once only.
///         Price increases wait 2 days (queue/execute); decreases and (de)activation are immediate.
contract CrusadeServices is EngineAdmin {
    using SafeTx for address;

    uint8 public constant KIND_X402 = 0;
    uint8 public constant KIND_SUBSCRIPTION = 1;
    uint64 public constant SUBSCRIPTION_PERIOD = 30 days;

    uint8 internal constant SRC_SUBSCRIPTION = 1; // CrusadeTithe source ids
    uint8 internal constant SRC_X402 = 2;

    address public immutable quoteToken;
    address public immutable tithe;

    struct Service {
        uint128 price;        // in quote-token units
        uint8 kind;           // 0 x402 per call, 1 30-day subscription
        bool active;
        uint128 pendingPrice; // queued increase, 0 = none
        uint64 priceEta;
    }

    struct RefUse {
        address payer;
        uint64 paidAt;
        uint32 serviceId;
    }

    Service[] internal _services;
    /// @notice user => serviceId => subscription end (unix seconds)
    mapping(address => mapping(uint256 => uint64)) public paidUntil;
    /// @notice Who used a ref, when, for which service. payer == 0 means unused.
    mapping(bytes32 => RefUse) public refs;

    error UnknownService();
    error Inactive();
    error BadKind();
    error RefUsed();
    error RefRequired();
    error WrongAmount();

    event ServiceAdded(uint256 indexed serviceId, uint8 kind, uint256 price);
    event ServiceActive(uint256 indexed serviceId, bool active);
    event PriceDecreased(uint256 indexed serviceId, uint256 oldPrice, uint256 newPrice);
    event PriceIncreaseQueued(uint256 indexed serviceId, uint256 newPrice, uint64 eta);
    event PriceIncreaseCancelled(uint256 indexed serviceId);
    event PriceIncreased(uint256 indexed serviceId, uint256 oldPrice, uint256 newPrice);
    event Paid(uint256 indexed serviceId, address indexed payer, bytes32 indexed ref, uint256 price, uint64 paidUntil);

    constructor(address admin_, address quoteToken_, address tithe_) EngineAdmin(admin_) {
        if (quoteToken_.code.length == 0 || tithe_.code.length == 0) revert BadParam();
        quoteToken = quoteToken_;
        tithe = tithe_;
    }

    // ------------------------------------------------------------------ paying

    /// @notice Pay one service at its current price (approve this contract for the price first).
    /// @param ref x402 request hash (required for x402, optional for subscriptions); a non-zero ref is single-use.
    function pay(uint256 serviceId, bytes32 ref) external nonReentrant returns (uint64 until) {
        if (serviceId >= _services.length) revert UnknownService();
        Service storage s = _services[serviceId];
        if (!s.active) revert Inactive();
        if (ref == bytes32(0)) {
            if (s.kind == KIND_X402) revert RefRequired();
        } else {
            if (refs[ref].payer != address(0)) revert RefUsed();
            refs[ref] = RefUse(msg.sender, uint64(block.timestamp), uint32(serviceId));
        }

        uint256 price = s.price;
        address q = quoteToken;
        uint256 before = q.balanceOf(address(this));
        q.pull(msg.sender, address(this), price);
        if (q.balanceOf(address(this)) - before != price) revert WrongAmount();

        q.approve(tithe, price);
        ICrusadeTithePay(tithe).pay(s.kind == KIND_X402 ? SRC_X402 : SRC_SUBSCRIPTION, price, ref);
        q.approve(tithe, 0);

        if (s.kind == KIND_SUBSCRIPTION) {
            uint64 cur = paidUntil[msg.sender][serviceId];
            uint64 start = cur > block.timestamp ? cur : uint64(block.timestamp);
            until = start + SUBSCRIPTION_PERIOD;
            paidUntil[msg.sender][serviceId] = until;
        }
        emit Paid(serviceId, msg.sender, ref, price, until);
    }

    /// @notice Subscription access right now. x402 services are paid per call (check `refs(ref)`), so this is false.
    function hasAccess(address user, uint256 serviceId) external view returns (bool) {
        if (serviceId >= _services.length) return false;
        Service storage s = _services[serviceId];
        if (!s.active || s.kind != KIND_SUBSCRIPTION) return false;
        return paidUntil[user][serviceId] > block.timestamp;
    }

    function services(uint256 serviceId) external view returns (Service memory) {
        if (serviceId >= _services.length) revert UnknownService();
        return _services[serviceId];
    }

    function serviceCount() external view returns (uint256) {
        return _services.length;
    }

    // ------------------------------------------------------------------ admin

    /// @notice A new service starts active at its price.
    function addService(uint128 price, uint8 kind) external onlyAdmin returns (uint256 serviceId) {
        if (price == 0) revert BadParam();
        if (kind > KIND_SUBSCRIPTION) revert BadKind();
        serviceId = _services.length;
        if (serviceId > type(uint32).max) revert BadParam();
        _services.push(Service(price, kind, true, 0, 0));
        emit ServiceAdded(serviceId, kind, price);
    }

    /// @notice Immediate: turning a service off or back on never changes what anyone pays.
    function setActive(uint256 serviceId, bool active) external onlyAdmin {
        _get(serviceId).active = active;
        emit ServiceActive(serviceId, active);
    }

    /// @notice Immediate: cheaper is always fine.
    function decreasePrice(uint256 serviceId, uint128 newPrice) external onlyAdmin {
        Service storage s = _get(serviceId);
        if (newPrice == 0 || newPrice >= s.price) revert BadParam();
        emit PriceDecreased(serviceId, s.price, newPrice);
        s.price = newPrice;
    }

    function queuePriceIncrease(uint256 serviceId, uint128 newPrice) external onlyAdmin {
        Service storage s = _get(serviceId);
        if (newPrice <= s.price) revert BadParam();
        s.pendingPrice = newPrice;
        s.priceEta = _eta();
        emit PriceIncreaseQueued(serviceId, newPrice, s.priceEta);
    }

    function cancelPriceIncrease(uint256 serviceId) external onlyAdmin {
        Service storage s = _get(serviceId);
        if (s.priceEta == 0) revert NothingPending();
        s.pendingPrice = 0;
        s.priceEta = 0;
        emit PriceIncreaseCancelled(serviceId);
    }

    /// @notice Apply a queued increase after its 2-day timelock. Anyone may call.
    function executePriceIncrease(uint256 serviceId) external {
        Service storage s = _get(serviceId);
        _ready(s.priceEta);
        uint128 p = s.pendingPrice;
        s.pendingPrice = 0;
        s.priceEta = 0;
        emit PriceIncreased(serviceId, s.price, p);
        s.price = p;
    }

    function _get(uint256 serviceId) internal view returns (Service storage) {
        if (serviceId >= _services.length) revert UnknownService();
        return _services[serviceId];
    }

    function _dropPending() internal override {
        uint256 n = _services.length;
        for (uint256 i = 0; i < n; i++) {
            if (_services[i].priceEta != 0) {
                _services[i].pendingPrice = 0;
                _services[i].priceEta = 0;
                emit PriceIncreaseCancelled(i);
            }
        }
    }
}
