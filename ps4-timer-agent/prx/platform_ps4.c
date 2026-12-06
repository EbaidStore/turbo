/*
 * Orbis platform implementation for the Shift PS4 Timer Agent.
 *
 * This file is the only place that knows about the PS4 SDK. It binds the
 * portable agent loop to the real clock, network, storage and UI.
 */
#include "agent_loop.h"
#include "ps4_platform.h"

#include "shift/agent_config.h"

#include <orbis/Sysmodule.h>
#include <orbis/libkernel.h>

#include <stdio.h>
#include <string.h>

#define PS4_CONF_PATH "/data/shift/agent.conf"
#define PS4_LOG_PATH "/data/shift/agent.log"

/* Implemented in net_ps4.c, store_ps4.c and ui_ps4.c. */
int ps4_net_init(void);
void ps4_net_shutdown(void);
void ps4_net_set_timeout(int ms);
int ps4_http_exchange(void *ctx, const char *host, int port,
                      const char *request, size_t request_len,
                      char *response, size_t response_cap,
                      size_t *response_len);

int ps4_storage_init(void);
int ps4_read_file(void *ctx, const char *path, char *out, size_t cap,
                  size_t *out_len);
int ps4_write_file(void *ctx, const char *path, const char *data, size_t len);

int ps4_ui_init(void);
void ps4_ui_shutdown(void);
void ps4_ui_notify(void *ctx, const char *text);
int ps4_ui_dialog(void *ctx, const char *title, const char *text);
void ps4_ui_poll(void *ctx);
void ps4_ui_set_input_block(void *ctx, int blocked);

/* ---- time --------------------------------------------------------------- */

static int64_t ps4_mono_ms(void) {
    return (int64_t)(sceKernelGetProcessTime() / 1000ULL);
}

static int64_t ps4_wall_ts(void) {
    OrbisKernelTimeval tv;
    memset(&tv, 0, sizeof(tv));
    if (sceKernelGettimeofday(&tv) == 0) {
        return (int64_t)tv.tv_sec;
    }
    /* No RTC: signatures fall back to the monotonic clock. The first signed
     * response still corrects the offset once the network is up. */
    return ps4_mono_ms() / 1000;
}

/* ---- logging ------------------------------------------------------------ */

static void ps4_log(void *ctx, const char *message) {
    int32_t fd;
    char line[320];
    int n;

    (void)ctx;
    if (!message) return;
    n = snprintf(line, sizeof(line), "[%lld] %s\n",
                 (long long)ps4_wall_ts(), message);
    if (n <= 0) return;
    if ((size_t)n >= sizeof(line)) n = (int)sizeof(line) - 1;

    fd = sceKernelOpen(PS4_LOG_PATH,
                       0x0001 /* O_WRONLY */ | 0x0200 /* O_CREAT */ | 0x0008 /* O_APPEND */,
                       0777);
    if (fd < 0) return;
    sceKernelWrite(fd, line, (size_t)n);
    sceKernelClose(fd);
}

/* ---- sysmodules --------------------------------------------------------- */

static void ps4_load_sysmodules(void) {
    /* Internal ids are needed inside a game process; public ids for libs that
     * expose one. Failures are non fatal, the library may already be loaded. */
    sceSysmoduleLoadModuleInternal(ORBIS_SYSMODULE_INTERNAL_NET);
    sceSysmoduleLoadModuleInternal(ORBIS_SYSMODULE_INTERNAL_COMMON_DIALOG);
    sceSysmoduleLoadModule(ORBIS_SYSMODULE_MESSAGE_DIALOG);
    sceSysmoduleLoadModuleInternal(ORBIS_SYSMODULE_INTERNAL_SYSTEM_SERVICE);
}

/* ---- configuration ------------------------------------------------------ */

int ps4_config_load(agent_config *cfg, char *err, size_t err_cap) {
    char raw[8192];
    size_t len = 0;
    int rc;

    if (!cfg) return AGENT_ERR_INVALID;
    if (err && err_cap) err[0] = '\0';

    if (ps4_read_file(NULL, PS4_CONF_PATH, raw, sizeof(raw), &len) != AGENT_OK) {
        if (err) snprintf(err, err_cap, "config: cannot read %s", PS4_CONF_PATH);
        return AGENT_ERR_IO;
    }
    rc = agent_config_load(cfg, raw, len, err, err_cap);
    if (rc == AGENT_OK) {
        ps4_net_set_timeout(cfg->request_timeout_ms);
    }
    return rc;
}

/* ---- binding ------------------------------------------------------------ */

void ps4_platform_bind(agent_platform *plat) {
    memset(plat, 0, sizeof(*plat));
    plat->mono_ms = ps4_mono_ms;
    plat->wall_ts = ps4_wall_ts;
    plat->http_exchange = ps4_http_exchange;
    plat->read_file = ps4_read_file;
    plat->write_file = ps4_write_file;
    plat->notify = ps4_ui_notify;
    plat->dialog = ps4_ui_dialog;
    plat->set_input_block = ps4_ui_set_input_block;
    plat->ui_poll = ps4_ui_poll;
    plat->log = ps4_log;
    plat->ctx = NULL;
}

int ps4_platform_init(void) {
    ps4_load_sysmodules();
    ps4_storage_init();
    if (ps4_net_init() != AGENT_OK) {
        ps4_log(NULL, "network init failed");
        return AGENT_ERR_IO;
    }
    if (ps4_ui_init() != AGENT_OK) {
        ps4_log(NULL, "ui init failed");
    }
    return AGENT_OK;
}

void ps4_platform_shutdown(void) {
    ps4_ui_shutdown();
    ps4_net_shutdown();
}
