#include "test_util.h"

#include "shift/agent_runtime.h"

#define T0 1000000LL

static agent_command make_cmd(agent_command_type type, const char *id, int64_t seq) {
    agent_command cmd;
    memset(&cmd, 0, sizeof(cmd));
    cmd.type = type;
    agent_strlcpy(cmd.id, id, sizeof(cmd.id));
    cmd.seq = seq;
    cmd.end_reason = AGENT_END_CASHIER;
    return cmd;
}

static agent_command start_cmd(const char *id, int64_t seq, const char *session, int minutes) {
    agent_command cmd = make_cmd(AGENT_CMD_START, id, seq);
    agent_strlcpy(cmd.session_id, session, sizeof(cmd.session_id));
    cmd.planned_minutes = minutes;
    cmd.rate_minor = 2500;
    agent_strlcpy(cmd.currency, "EGP", sizeof(cmd.currency));
    agent_strlcpy(cmd.customer, "أحمد", sizeof(cmd.customer));
    return cmd;
}

static agent_command extend_cmd(const char *id, int64_t seq, const char *session, int minutes) {
    agent_command cmd = make_cmd(AGENT_CMD_EXTEND, id, seq);
    agent_strlcpy(cmd.session_id, session, sizeof(cmd.session_id));
    cmd.add_minutes = minutes;
    return cmd;
}

void test_runtime(void) {
    agent_runtime rt;
    agent_apply_result ap;
    agent_tick_result tick;
    agent_command cmd;
    int64_t deadline;

    agent_runtime_init(&rt, 300, AGENT_LOCK_OVERLAY);
    cmd = start_cmd("c0", 1, "s1", 60);
    ap = agent_runtime_apply(&rt, &cmd, T0, 1765000000);
    CHECK(ap.status == AGENT_APPLY_BAD_STATE);
    CHECK(rt.state == AGENT_STATE_UNPROVISIONED);

    agent_runtime_set_provisioned(&rt, 1);
    CHECK(rt.state == AGENT_STATE_IDLE);

    cmd = start_cmd("c1", 2, "s1", 60);
    ap = agent_runtime_apply(&rt, &cmd, T0, 1765000000);
    CHECK(ap.status == AGENT_APPLY_APPLIED);
    CHECK(ap.ui == AGENT_UI_STARTED);
    CHECK(rt.state == AGENT_STATE_RUNNING);
    CHECK_STR_EQ(rt.session_id, "s1");
    CHECK_STR_EQ(rt.customer, "أحمد");
    CHECK_I64(agent_runtime_remaining_sec(&rt, T0), 3600);
    deadline = rt.deadline_mono_ms;
    CHECK_I64(deadline, T0 + 3600000);

    /* Re-applying the same command is idempotent. */
    ap = agent_runtime_apply(&rt, &cmd, T0 + 1000, 1765000001);
    CHECK(ap.status == AGENT_APPLY_DUPLICATE);
    CHECK_I64(rt.deadline_mono_ms, deadline);

    tick = agent_runtime_tick(&rt, T0 + 3600000 - 300001);
    CHECK(!tick.warn_now);
    CHECK(rt.state == AGENT_STATE_RUNNING);

    tick = agent_runtime_tick(&rt, T0 + 3600000 - 300000);
    CHECK(tick.warn_now);
    CHECK(tick.state_changed);
    CHECK(rt.state == AGENT_STATE_WARN);
    CHECK_I64(agent_runtime_remaining_sec(&rt, T0 + 3600000 - 300000), 300);

    tick = agent_runtime_tick(&rt, T0 + 3600000);
    CHECK(tick.expired_now);
    CHECK(rt.state == AGENT_STATE_EXPIRED);
    CHECK(rt.lock_requested == 1);
    CHECK(rt.lock_applied == 0);
    CHECK(rt.end_reason == AGENT_END_TIMEOUT);
    CHECK_I64(agent_runtime_remaining_sec(&rt, T0 + 3600000), 0);

    tick = agent_runtime_tick(&rt, T0 + 3600001);
    CHECK(tick.lock_pending == 1);
    agent_runtime_mark_lock_attempted(&rt);
    tick = agent_runtime_tick(&rt, T0 + 3600002);
    CHECK(tick.lock_pending == 0);

    agent_runtime_lock_applied(&rt);
    CHECK(rt.state == AGENT_STATE_LOCKED);
    CHECK(rt.lock_applied == 1);

    /* Extension while locked must release the lock and resume immediately. */
    cmd = extend_cmd("c2", 3, "s1", 30);
    ap = agent_runtime_apply(&rt, &cmd, T0 + 3600000, 1765003600);
    CHECK(ap.status == AGENT_APPLY_APPLIED);
    CHECK(ap.release_lock == 1);
    CHECK(ap.ui == AGENT_UI_EXTENDED);
    CHECK(rt.state == AGENT_STATE_RUNNING);
    CHECK_I64(agent_runtime_remaining_sec(&rt, T0 + 3600000), 1800);
    CHECK(rt.lock_requested == 0 && rt.lock_applied == 0);

    /* Wrong session is rejected and does not move the deadline. */
    deadline = rt.deadline_mono_ms;
    cmd = extend_cmd("c3", 4, "other", 15);
    ap = agent_runtime_apply(&rt, &cmd, T0 + 3600000, 1765003600);
    CHECK(ap.status == AGENT_APPLY_WRONG_SESSION);
    CHECK_I64(rt.deadline_mono_ms, deadline);

    /* Stale sequence numbers are ignored. */
    cmd = make_cmd(AGENT_CMD_PING, "c4", 3);
    ap = agent_runtime_apply(&rt, &cmd, T0 + 3600000, 1765003600);
    CHECK(ap.status == AGENT_APPLY_STALE);

    /* End is authoritative and leaves an end screen until dismissed. */
    cmd = make_cmd(AGENT_CMD_END, "c5", 5);
    agent_strlcpy(cmd.session_id, "s1", sizeof(cmd.session_id));
    ap = agent_runtime_apply(&rt, &cmd, T0 + 3610000, 1765003610);
    CHECK(ap.status == AGENT_APPLY_APPLIED);
    CHECK(ap.ui == AGENT_UI_ENDED);
    CHECK(rt.state == AGENT_STATE_ENDED);
    CHECK(rt.end_reason == AGENT_END_CASHIER);

    agent_runtime_dismiss_end(&rt);
    CHECK(rt.state == AGENT_STATE_IDLE);
    CHECK_STR_EQ(rt.session_id, "");

    /* A fresh start after the end screen works. */
    cmd = start_cmd("c6", 6, "s3", 60);
    ap = agent_runtime_apply(&rt, &cmd, T0 + 3800000, 1765003800);
    CHECK(ap.status == AGENT_APPLY_APPLIED);
    CHECK(rt.state == AGENT_STATE_RUNNING);
    tick = agent_runtime_tick(&rt, T0 + 3800000 + 55 * 60000);
    CHECK(tick.warn_now);
    CHECK(rt.state == AGENT_STATE_WARN);

    /* Config command lowers the warning threshold; the tick downgrades WARN. */
    cmd = make_cmd(AGENT_CMD_CONFIG, "c7", 7);
    cmd.has_warn_sec = 1;
    cmd.warn_sec = 60;
    ap = agent_runtime_apply(&rt, &cmd, T0 + 3800000 + 55 * 60000, 1765007100);
    CHECK(ap.status == AGENT_APPLY_APPLIED);
    tick = agent_runtime_tick(&rt, T0 + 3800000 + 55 * 60000);
    CHECK(tick.state_changed);
    CHECK(rt.state == AGENT_STATE_RUNNING);

    /* Lock-off devices raise no lock request on expiry. */
    agent_runtime_init(&rt, 300, AGENT_LOCK_OFF);
    agent_runtime_set_provisioned(&rt, 1);
    cmd = start_cmd("d1", 1, "s9", 1);
    CHECK(agent_runtime_apply(&rt, &cmd, T0, 1765000000).status == AGENT_APPLY_APPLIED);
    tick = agent_runtime_tick(&rt, T0 + 60000);
    CHECK(tick.expired_now);
    CHECK(rt.lock_requested == 0);

    /* Ending a locked session requests a lock release. */
    agent_runtime_init(&rt, 300, AGENT_LOCK_OVERLAY);
    agent_runtime_set_provisioned(&rt, 1);
    cmd = start_cmd("e1", 1, "s10", 1);
    CHECK(agent_runtime_apply(&rt, &cmd, T0, 1765000000).status == AGENT_APPLY_APPLIED);
    agent_runtime_tick(&rt, T0 + 60000);
    agent_runtime_lock_applied(&rt);
    CHECK(rt.state == AGENT_STATE_LOCKED);
    cmd = make_cmd(AGENT_CMD_END, "e2", 2);
    ap = agent_runtime_apply(&rt, &cmd, T0 + 61000, 1765000061);
    CHECK(ap.status == AGENT_APPLY_APPLIED);
    CHECK(ap.release_lock == 1);
    CHECK(rt.state == AGENT_STATE_ENDED);

    /* Restore after reboot keeps the remaining time. */
    agent_runtime_init(&rt, 300, AGENT_LOCK_OVERLAY);
    agent_runtime_set_provisioned(&rt, 1);
    agent_runtime_restore(&rt, "s11", 120, 2500, "EGP", "منى", T0);
    CHECK(rt.state == AGENT_STATE_RUNNING);
    CHECK_I64(agent_runtime_remaining_sec(&rt, T0), 120);
    CHECK_STR_EQ(rt.session_id, "s11");
    tick = agent_runtime_tick(&rt, T0 + 120000);
    CHECK(tick.expired_now);

    /* Reset clears a running session but keeps provisioning. */
    agent_runtime_reset(&rt);
    CHECK(rt.state == AGENT_STATE_IDLE);
    CHECK(rt.provisioned == 1);
    CHECK_STR_EQ(rt.session_id, "");
}
