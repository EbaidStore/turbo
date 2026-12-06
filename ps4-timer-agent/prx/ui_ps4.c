/*
 * Orbis UI: system notifications, an optional message dialog and best-effort
 * input suppression.
 *
 * The message dialog is opened asynchronously. The agent loop keeps running
 * (and keeps heartbeating) while the player reads the screen, and ui_poll()
 * closes it when the player presses OK. System notifications are the always
 * available fallback when the running game refuses system dialogs.
 */
#include "shift/agent_types.h"

#include <orbis/CommonDialog.h>
#include <orbis/MsgDialog.h>
#include <orbis/libkernel.h>

#include <stdio.h>
#include <string.h>

#ifndef AGENT_ENABLE_MSDIALOG
#define AGENT_ENABLE_MSDIALOG 1
#endif

#ifndef AGENT_ENABLE_INPUT_BLOCK
#define AGENT_ENABLE_INPUT_BLOCK 0
#endif

static int g_ui_initialized = 0;
static int g_dialog_open = 0;
static int g_dialog_closed = 0;
static int g_input_blocked = 0;
#if AGENT_ENABLE_MSDIALOG
static OrbisMsgDialogParam g_param;
static OrbisMsgDialogUserMessageParam g_user;
static char g_text[2048];
static int g_pending = 0;
static char g_pending_title[160];
static char g_pending_text[1792];
#endif

int ps4_ui_init(void) {
    if (g_ui_initialized) return AGENT_OK;
    sceCommonDialogInitialize();
    sceMsgDialogInitialize();
    g_ui_initialized = 1;
    return AGENT_OK;
}

void ps4_ui_shutdown(void) {
    if (!g_ui_initialized) return;
    if (g_dialog_open) {
        sceMsgDialogClose();
        g_dialog_open = 0;
    }
#if AGENT_ENABLE_MSDIALOG
    g_pending = 0;
#endif
    sceMsgDialogTerminate();
    g_ui_initialized = 0;
}

void ps4_ui_notify(void *ctx, const char *text) {
    OrbisNotificationRequest req;
    (void)ctx;
    if (!text) return;
    memset(&req, 0, sizeof(req));
    req.type = NotificationRequest;
    req.reqId = -1;
    req.priority = 0;
    snprintf(req.message, sizeof(req.message), "%s", text);
    sceKernelSendNotificationRequest(0, &req, sizeof(req), 0);
}

int ps4_ui_take_dialog_closed(void) {
    int closed = g_dialog_closed;
    g_dialog_closed = 0;
    return closed;
}

#if AGENT_ENABLE_MSDIALOG
static int ps4_open_dialog(const char *title, const char *text) {
    OrbisCommonDialogBaseParam *base;

    if (!g_ui_initialized) ps4_ui_init();
    if (g_dialog_open) {
        /*
         * One system dialog at a time. Keep the newest message so a session
         * that is extended while the end screen is up gets a fresh dialog as
         * soon as the player dismisses the old one.
         */
        snprintf(g_pending_title, sizeof(g_pending_title), "%s", title ? title : "");
        snprintf(g_pending_text, sizeof(g_pending_text), "%s", text ? text : "");
        g_pending = 1;
        return AGENT_OK;
    }

    snprintf(g_text, sizeof(g_text), "%s\n\n%s",
             title ? title : "", text ? text : "");

    memset(&g_user, 0, sizeof(g_user));
    g_user.buttonType = ORBIS_MSG_DIALOG_BUTTON_TYPE_OK;
    g_user.msg = g_text;

    memset(&g_param, 0, sizeof(g_param));
    base = &g_param.baseParam;
    base->size = sizeof(*base);
    base->magic = ORBIS_COMMON_DIALOG_MAGIC_NUMBER;
    g_param.size = sizeof(g_param);
    g_param.mode = ORBIS_MSG_DIALOG_MODE_USER_MSG;
    g_param.userMsgParam = &g_user;

    if (sceMsgDialogOpen(&g_param) < 0) {
        return AGENT_ERR_IO;
    }
    g_dialog_open = 1;
    g_dialog_closed = 0;
    return AGENT_OK;
}
#endif

int ps4_ui_dialog(void *ctx, const char *title, const char *text) {
    (void)ctx;
#if AGENT_ENABLE_MSDIALOG
    if (ps4_open_dialog(title, text) == AGENT_OK) {
        return AGENT_OK;
    }
#endif
    ps4_ui_notify(NULL, text);
    return AGENT_ERR_UNSUPPORTED;
}

void ps4_ui_poll(void *ctx) {
    OrbisCommonDialogStatus status;
    (void)ctx;
#if AGENT_ENABLE_MSDIALOG
    if (!g_dialog_open && g_pending) {
        /* Give the previous dialog a polling interval to finish closing. */
        g_pending = 0;
        if (ps4_open_dialog(g_pending_title, g_pending_text) != AGENT_OK) {
            g_pending = 1;
        }
        return;
    }
#endif
    if (!g_dialog_open) return;

    status = sceMsgDialogUpdateStatus();
    if (status == ORBIS_COMMON_DIALOG_STATUS_FINISHED) {
        OrbisMsgDialogResult result;
        memset(&result, 0, sizeof(result));
        sceMsgDialogGetResult(&result);
        sceMsgDialogClose();
        g_dialog_open = 0;
#if AGENT_ENABLE_MSDIALOG
        if (!g_pending) g_dialog_closed = 1;
#else
        g_dialog_closed = 1;
#endif
    } else if (status == ORBIS_COMMON_DIALOG_STATUS_NONE) {
        /* The dialog was dismissed by the system or the game. */
        g_dialog_open = 0;
#if AGENT_ENABLE_MSDIALOG
        if (!g_pending) g_dialog_closed = 1;
#else
        g_dialog_closed = 1;
#endif
    }
}

void ps4_ui_set_input_block(void *ctx, int blocked) {
    (void)ctx;
#if AGENT_ENABLE_INPUT_BLOCK && AGENT_ENABLE_MSDIALOG
    /*
     * Best effort only: a mandatory dialog captures the pad while it is on
     * screen. Several games still process input behind it, which is why this
     * path is disabled at compile time by default.
     */
    if (blocked && !g_input_blocked) {
        if (g_ui_initialized && !g_dialog_open) {
            ps4_open_dialog("\xD8\xA7\xD9\x84\xD8\xAC\xD9\x87\xD8\xA7\xD8\xB2 \xD9\x85\xD9\x82\xD9\x81\xD9\x84",
                            "\xD8\xA7\xD9\x86\xD8\xAA\xD9\x87\xD9\x89 \xD8\xA7\xD9\x84\xD9\x88\xD9\x82\xD8\xAA.\n"
                            "\xD9\x8A\xD8\xB1\xD8\xAC\xD9\x89 \xD8\xA7\xD9\x84\xD8\xAA\xD8\xAC\xD8\xAF\xD9\x8A\xD8\xAF \xD9\x85\xD9\x86 \xD8\xA7\xD9\x84\xD9\x83\xD8\xA7\xD8\xB4\xD9\x8A\xD8\xB1.");
            g_input_blocked = 1;
        }
    } else if (!blocked && g_input_blocked) {
        if (g_dialog_open) {
            sceMsgDialogClose();
            g_dialog_open = 0;
        }
        g_input_blocked = 0;
    }
#else
    (void)blocked;
    (void)g_input_blocked;
#endif
}
