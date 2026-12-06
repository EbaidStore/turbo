/*
 * Orbis file storage for configuration and crash-safe session snapshots.
 *
 * All paths live under /data/shift. Reads and writes use the kernel file API
 * so the agent does not depend on libc stdio being initialised inside the game
 * process. Writes go to a temporary file and are renamed into place.
 */
#include "shift/agent_types.h"

#include <orbis/libkernel.h>

#include <stdio.h>
#include <string.h>

#define ORBIS_O_RDONLY 0x0000
#define ORBIS_O_WRONLY 0x0001
#define ORBIS_O_CREAT  0x0200
#define ORBIS_O_TRUNC  0x0400

#define SHIFT_DATA_DIR "/data/shift"

static void ps4_ensure_dir(void) {
    /* EEXIST is expected and harmless. */
    sceKernelMkdir(SHIFT_DATA_DIR, 0777);
}

int ps4_storage_init(void) {
    ps4_ensure_dir();
    return AGENT_OK;
}

int ps4_read_file(void *ctx, const char *path, char *out, size_t cap, size_t *out_len) {
    int32_t fd;
    size_t used = 0;

    (void)ctx;
    if (!path || !out || cap == 0) return AGENT_ERR_INVALID;
    fd = sceKernelOpen(path, ORBIS_O_RDONLY, 0);
    if (fd < 0) return AGENT_ERR_IO;

    for (;;) {
        size_t n;
        if (used + 1 >= cap) break;
        n = sceKernelRead(fd, out + used, cap - 1 - used);
        if (n == 0) break;
        if ((int32_t)n < 0) {
            sceKernelClose(fd);
            return AGENT_ERR_IO;
        }
        used += n;
    }
    sceKernelClose(fd);
    out[used] = '\0';
    if (out_len) *out_len = used;
    return AGENT_OK;
}

int ps4_write_file(void *ctx, const char *path, const char *data, size_t len) {
    char tmp[160];
    int32_t fd;
    size_t written = 0;

    (void)ctx;
    if (!path || (!data && len > 0)) return AGENT_ERR_INVALID;
    ps4_ensure_dir();

    if (strlen(path) + 5 >= sizeof(tmp)) return AGENT_ERR_OVERFLOW;
    snprintf(tmp, sizeof(tmp), "%s.tmp", path);

    fd = sceKernelOpen(tmp, ORBIS_O_WRONLY | ORBIS_O_CREAT | ORBIS_O_TRUNC, 0777);
    if (fd < 0) return AGENT_ERR_IO;

    while (written < len) {
        size_t n = sceKernelWrite(fd, data + written, len - written);
        if (n == 0 || (int32_t)n < 0) {
            sceKernelClose(fd);
            sceKernelUnlink(tmp);
            return AGENT_ERR_IO;
        }
        written += n;
    }
    sceKernelFsync(fd);
    sceKernelClose(fd);

    sceKernelUnlink(path);
    if (sceKernelRename(tmp, path) < 0) {
        sceKernelUnlink(tmp);
        return AGENT_ERR_IO;
    }
    return AGENT_OK;
}
