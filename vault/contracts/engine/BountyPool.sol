// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {EngineAdmin, SafeTx} from "./EngineBase.sol";

/// @title BountyPool: pays people who report new threats (malicious npm packages, drainer sites, poisoned addresses).
/// @notice The only way out is an award:
///         1. the council proposes (reporter, token, amount, reportHash); the amount is capped at 10% of the pool's
///            free balance of that token (balance minus awards already pending);
///         2. a 48-hour window follows, in which the council or any watcher can cancel;
///         3. after the window anyone can execute, and the amount goes to the reporter.
///         The council (= `admin`) changes only through a 2-day timelocked two-step handover and cannot be renounced.
///         Watchers can be added at once, but removing one waits 2 days, so a council cannot silently drop the people
///         who can veto it. A watcher may resign at once.
contract BountyPool is EngineAdmin {
    using SafeTx for address;

    uint64 public constant AWARD_DELAY = 48 hours;
    uint16 public constant MAX_AWARD_BPS = 1_000; // 10%

    enum Status { None, Pending, Executed, Cancelled }

    struct Award {
        address reporter;
        address token;      // address(0) = ETH
        uint256 amount;
        bytes32 reportHash; // hash of the public report
        uint64 eta;         // executable from
        Status status;
    }

    Award[] internal _awards;
    /// @notice token => amount promised to pending awards
    mapping(address => uint256) public reserved;
    /// @notice token => amount ever paid out
    mapping(address => uint256) public totalPaid;
    /// @notice A report can back one live award (freed again if that award is cancelled).
    mapping(bytes32 => bool) public reportUsed;

    mapping(address => bool) public isWatcher;
    mapping(address => uint64) public watcherRemovalEta;

    error NotAllowed();
    error NotPending();
    error OverCap();
    error ReportUsed();
    error CannotRenounce();

    event Funded(address indexed from, uint256 amount);
    event AwardProposed(uint256 indexed id, address indexed reporter, address indexed token, uint256 amount, bytes32 reportHash, uint64 eta);
    event AwardExecuted(uint256 indexed id, address indexed reporter, address indexed token, uint256 amount);
    event AwardCancelled(uint256 indexed id, address indexed by);
    event WatcherAdded(address indexed watcher);
    event WatcherRemovalQueued(address indexed watcher, uint64 eta);
    event WatcherRemovalCancelled(address indexed watcher);
    event WatcherRemoved(address indexed watcher);

    constructor(address council_, address[] memory watchers_) EngineAdmin(council_) {
        for (uint256 i = 0; i < watchers_.length; i++) _addWatcher(watchers_[i]);
    }

    receive() external payable {
        emit Funded(msg.sender, msg.value);
    }

    /// @notice The council is this contract's admin.
    function council() external view returns (address) {
        return admin;
    }

    // ------------------------------------------------------------------ awards

    function propose(address reporter, address token, uint256 amount, bytes32 reportHash)
        external
        onlyAdmin
        returns (uint256 id)
    {
        if (reporter == address(0) || amount == 0 || reportHash == bytes32(0)) revert BadParam();
        if (reportUsed[reportHash]) revert ReportUsed();
        uint256 bal = token.balanceOf(address(this));
        uint256 free = bal > reserved[token] ? bal - reserved[token] : 0;
        if (amount * 10_000 > free * MAX_AWARD_BPS) revert OverCap();

        reportUsed[reportHash] = true;
        reserved[token] += amount;
        uint64 eta = uint64(block.timestamp) + AWARD_DELAY;
        id = _awards.length;
        _awards.push(Award(reporter, token, amount, reportHash, eta, Status.Pending));
        emit AwardProposed(id, reporter, token, amount, reportHash, eta);
    }

    /// @notice Pay a pending award after its 48-hour window. Anyone may call.
    function execute(uint256 id) external nonReentrant {
        Award storage a = _award(id);
        if (a.status != Status.Pending) revert NotPending();
        if (block.timestamp < a.eta) revert TooEarly();
        a.status = Status.Executed;
        reserved[a.token] -= a.amount;
        totalPaid[a.token] += a.amount;
        a.token.send(a.reporter, a.amount);
        emit AwardExecuted(id, a.reporter, a.token, a.amount);
    }

    /// @notice Watchers can cancel during the 48-hour window; the council can cancel any award not yet executed
    ///         (e.g. one whose reporter address cannot receive).
    function cancel(uint256 id) external {
        Award storage a = _award(id);
        if (a.status != Status.Pending) revert NotPending();
        if (msg.sender != admin) {
            if (!isWatcher[msg.sender] || block.timestamp >= a.eta) revert NotAllowed();
        }
        a.status = Status.Cancelled;
        reserved[a.token] -= a.amount;
        reportUsed[a.reportHash] = false;
        emit AwardCancelled(id, msg.sender);
    }

    function awards(uint256 id) external view returns (Award memory) {
        return _award(id);
    }

    function awardCount() external view returns (uint256) {
        return _awards.length;
    }

    /// @notice Balance of `token` not promised to a pending award.
    function freeBalance(address token) external view returns (uint256) {
        uint256 bal = token.balanceOf(address(this));
        return bal > reserved[token] ? bal - reserved[token] : 0;
    }

    function _award(uint256 id) internal view returns (Award storage) {
        if (id >= _awards.length) revert BadParam();
        return _awards[id];
    }

    // ------------------------------------------------------------------ watchers

    function addWatcher(address w) external onlyAdmin {
        _addWatcher(w);
    }

    function queueWatcherRemoval(address w) external onlyAdmin {
        if (!isWatcher[w]) revert BadParam();
        uint64 eta = _eta();
        watcherRemovalEta[w] = eta;
        emit WatcherRemovalQueued(w, eta);
    }

    function cancelWatcherRemoval(address w) external onlyAdmin {
        if (watcherRemovalEta[w] == 0) revert NothingPending();
        watcherRemovalEta[w] = 0;
        emit WatcherRemovalCancelled(w);
    }

    /// @notice Anyone may apply a queued removal after its timelock.
    function executeWatcherRemoval(address w) external {
        _ready(watcherRemovalEta[w]);
        _removeWatcher(w);
    }

    /// @notice A watcher may step down at once.
    function resignWatcher() external {
        if (!isWatcher[msg.sender]) revert NotAllowed();
        _removeWatcher(msg.sender);
    }

    function _addWatcher(address w) internal {
        if (w == address(0) || isWatcher[w]) revert BadParam();
        isWatcher[w] = true;
        emit WatcherAdded(w);
    }

    function _removeWatcher(address w) internal {
        isWatcher[w] = false;
        watcherRemovalEta[w] = 0;
        emit WatcherRemoved(w);
    }

    // ------------------------------------------------------------------ council

    /// @notice Disabled: without a council no award could ever be proposed and the pool would be locked forever.
    function renounceAdmin() external pure override {
        revert CannotRenounce();
    }

    function _dropPending() internal override {}
}
