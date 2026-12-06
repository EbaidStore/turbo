/*
 * GoldHEN plugin entry point for the Shift PS4 Timer Agent.
 *
 * GoldHEN loads this PRX into an already running game. We start one worker
 * thread that owns the agent loop, so heartbeat, timers and UI polling never
 * block the game thread. plugin_unload sets a stop flag and joins it.
 */
#include "agent_loop.h"
#include "ps4_platform.h"

#include "shift/agent_config.h"

#include <orbis/_types/pthread.h>
#include <orbis/libkernel.h>

#include <stdint.h>
#include <stdio.h>
#include <string.h>

#ifndef attr_public
#define attr_public __attribute__((visibility("default")))
#endif
#ifndef attr_module_hidden
#define attr_module_hidden __attribute__((weak)) __attribute__((visibility("hidden")))
#endif

attr_public const char *g_pluginName = "shift_timer_agent";
attr_public const char *g_pluginDesc = "Shift PS4 timer agent (LAN)";
attr_public const char *g_pluginAuth = "Shift";
attr_public uint32_t g_pluginVersion = 0x00000100; /* 1.00 */

int ps4_platform_init(void);
void ps4_platform_shutdown(void);
void ps4_platform_bind(agent_platform *plat);
int ps4_config_load(agent_config *cfg, char *err, size_t err_cap);
void ps4_ui_notify(void *ctx, const char *text);
int ps4_ui_take_dialog_closed(void);

static agent_loop g_loop;
static agent_platform g_plat;
static agent_config g_cfg;

static volatile int g_stop = 0;
static volatile int g_busy = 0;
static OrbisPthread g_thread;
static int g_thread_created = 0;

static int64_t now_ms(void) {
    return (int64_t)(sceKernelGetProcessTime() / 1000ULL);
}

static void *agent_thread(void *arg) {
    (void)arg;
    agent_loop_start(&g_loop, now_ms());
    while (!g_stop) {
        agent_loop_step(&g_loop, now_ms());
        if (ps4_ui_take_dialog_closed() && g_loop.rt.state == AGENT_STATE_ENDED) {
            /* The player acknowledged the end screen: return to idle. */
            agent_loop_dismiss_end(&g_loop, now_ms());
        }
        sceKernelUsleep(200 * 1000);
    }
    g_busy = 0;
    return NULL;
}

static void start_thread(void) {
    OrbisPthreadAttr attr;
    if (g_thread_created) return;

    memset(&attr, 0, sizeof(attr));
    scePthreadAttrInit(&attr);
    scePthreadAttrSetdetachstate(&attr, ORBIS_PTHREAD_CREATE_DETACHED);
    if (scePthreadCreate(&g_thread, &attr, agent_thread, NULL, "shift-agent") == 0) {
        g_thread_created = 1;
        g_busy = 1;
        ps4_ui_notify(NULL, "Shift agent: started");
    } else {
        ps4_ui_notify(NULL, "Shift agent: cannot start thread");
    }
    scePthreadAttrDestroy(&attr);
}

int attr_public plugin_load(int32_t argc, const char *argv[]) {
    char err[160];

    (void)argc;
    (void)argv;

    if (g_busy) {
        ps4_ui_notify(NULL, "Shift agent already running");
        return 0;
    }

    if (ps4_platform_init() != AGENT_OK) {
        ps4_ui_notify(NULL, "Shift agent: init failed");
        return -1;
    }

    if (ps4_config_load(&g_cfg, err, sizeof(err)) != AGENT_OK) {
        char text[220];
        snprintf(text, sizeof(text), "Shift agent: %s", err[0] ? err : "invalid config");
        ps4_ui_notify(NULL, text);
        ps4_platform_shutdown();
        return -1;
    }

    ps4_platform_bind(&g_plat);
    agent_loop_init(&g_loop, &g_plat, &g_cfg);

    g_stop = 0;
    start_thread();
    return 0;
}

int attr_public plugin_unload(int32_t argc, const char *argv[]) {
    (void)argc;
    (void)argv;

    g_stop = 1;
    /* The worker is detached; wait briefly for it to leave the loop. */
    {
        int spin = 0;
        while (g_busy && spin < 50) {
            sceKernelUsleep(100 * 1000);
            spin++;
        }
    }
    g_thread_created = 0;
    ps4_platform_shutdown();
    ps4_ui_notify(NULL, "Shift agent: stopped");
    return 0;
}

int32_t attr_module_hidden module_start(int64_t argc, const void *args) {
    (void)argc;
    (void)args;
    return 0;
}

int32_t attr_module_hidden module_stop(int64_t argc, const void *args) {
    (void)argc;
    (void)args;
    return 0;
}
