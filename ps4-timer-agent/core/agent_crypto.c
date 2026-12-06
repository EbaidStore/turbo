#include "shift/agent_crypto.h"

#include <stdio.h>
#include <string.h>

static const uint32_t K[64] = {
    0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u,
    0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
    0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u,
    0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
    0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu,
    0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
    0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u,
    0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
    0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u,
    0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
    0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u,
    0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
    0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u,
    0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
    0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u,
    0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u
};

static uint32_t rotr32(uint32_t x, unsigned n) {
    return (x >> n) | (x << (32u - n));
}

static uint32_t load_be32(const uint8_t *p) {
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) |
           ((uint32_t)p[2] << 8) | (uint32_t)p[3];
}

static void store_be32(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)(v >> 24);
    p[1] = (uint8_t)(v >> 16);
    p[2] = (uint8_t)(v >> 8);
    p[3] = (uint8_t)v;
}

static void sha256_transform(agent_sha256_ctx *ctx, const uint8_t block[64]) {
    uint32_t w[64];
    uint32_t a, b, c, d, e, f, g, h;
    size_t i;

    for (i = 0; i < 16; i++) {
        w[i] = load_be32(block + i * 4);
    }
    for (i = 16; i < 64; i++) {
        uint32_t s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >> 3);
        uint32_t s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }

    a = ctx->state[0];
    b = ctx->state[1];
    c = ctx->state[2];
    d = ctx->state[3];
    e = ctx->state[4];
    f = ctx->state[5];
    g = ctx->state[6];
    h = ctx->state[7];

    for (i = 0; i < 64; i++) {
        uint32_t s1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
        uint32_t ch = (e & f) ^ ((~e) & g);
        uint32_t t1 = h + s1 + ch + K[i] + w[i];
        uint32_t s0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
        uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
        uint32_t t2 = s0 + maj;

        h = g;
        g = f;
        f = e;
        e = d + t1;
        d = c;
        c = b;
        b = a;
        a = t1 + t2;
    }

    ctx->state[0] += a;
    ctx->state[1] += b;
    ctx->state[2] += c;
    ctx->state[3] += d;
    ctx->state[4] += e;
    ctx->state[5] += f;
    ctx->state[6] += g;
    ctx->state[7] += h;
}

void agent_sha256_init(agent_sha256_ctx *ctx) {
    ctx->state[0] = 0x6a09e667u;
    ctx->state[1] = 0xbb67ae85u;
    ctx->state[2] = 0x3c6ef372u;
    ctx->state[3] = 0xa54ff53au;
    ctx->state[4] = 0x510e527fu;
    ctx->state[5] = 0x9b05688cu;
    ctx->state[6] = 0x1f83d9abu;
    ctx->state[7] = 0x5be0cd19u;
    ctx->total_bytes = 0;
    ctx->block_len = 0;
}

void agent_sha256_update(agent_sha256_ctx *ctx, const void *data, size_t len) {
    const uint8_t *p = (const uint8_t *)data;

    ctx->total_bytes += (uint64_t)len;

    if (ctx->block_len > 0) {
        size_t need = 64 - ctx->block_len;
        size_t take = len < need ? len : need;
        memcpy(ctx->block + ctx->block_len, p, take);
        ctx->block_len += take;
        p += take;
        len -= take;
        if (ctx->block_len == 64) {
            sha256_transform(ctx, ctx->block);
            ctx->block_len = 0;
        }
    }

    while (len >= 64) {
        sha256_transform(ctx, p);
        p += 64;
        len -= 64;
    }

    if (len > 0) {
        memcpy(ctx->block, p, len);
        ctx->block_len = len;
    }
}

void agent_sha256_final(agent_sha256_ctx *ctx, uint8_t out[AGENT_SHA256_LEN]) {
    uint64_t bits = ctx->total_bytes * 8u;
    uint8_t pad[72];
    size_t pad_len;
    size_t i;

    pad[0] = 0x80;
    pad_len = (ctx->block_len < 56) ? (56 - ctx->block_len) : (120 - ctx->block_len);
    memset(pad + 1, 0, pad_len - 1);
    for (i = 0; i < 8; i++) {
        pad[pad_len + i] = (uint8_t)(bits >> (56 - i * 8));
    }
    agent_sha256_update(ctx, pad, pad_len + 8);

    for (i = 0; i < 8; i++) {
        store_be32(out + i * 4, ctx->state[i]);
    }
    memset(ctx, 0, sizeof(*ctx));
}

void agent_sha256(const void *data, size_t len, uint8_t out[AGENT_SHA256_LEN]) {
    agent_sha256_ctx ctx;
    agent_sha256_init(&ctx);
    agent_sha256_update(&ctx, data, len);
    agent_sha256_final(&ctx, out);
}

void agent_hmac_sha256(const uint8_t *key, size_t key_len,
                       const void *data, size_t data_len,
                       uint8_t out[AGENT_SHA256_LEN]) {
    uint8_t block[64];
    uint8_t inner[AGENT_SHA256_LEN];
    agent_sha256_ctx ctx;
    size_t i;

    memset(block, 0, sizeof(block));
    if (key_len > sizeof(block)) {
        agent_sha256(key, key_len, block);
    } else if (key_len > 0) {
        memcpy(block, key, key_len);
    }

    for (i = 0; i < sizeof(block); i++) {
        block[i] ^= 0x36;
    }
    agent_sha256_init(&ctx);
    agent_sha256_update(&ctx, block, sizeof(block));
    agent_sha256_update(&ctx, data, data_len);
    agent_sha256_final(&ctx, inner);

    for (i = 0; i < sizeof(block); i++) {
        block[i] ^= 0x36 ^ 0x5c;
    }
    agent_sha256_init(&ctx);
    agent_sha256_update(&ctx, block, sizeof(block));
    agent_sha256_update(&ctx, inner, sizeof(inner));
    agent_sha256_final(&ctx, out);

    memset(block, 0, sizeof(block));
    memset(inner, 0, sizeof(inner));
}

void agent_hex_encode(const uint8_t *in, size_t in_len, char *out) {
    static const char digits[] = "0123456789abcdef";
    size_t i;
    for (i = 0; i < in_len; i++) {
        out[i * 2] = digits[in[i] >> 4];
        out[i * 2 + 1] = digits[in[i] & 0x0f];
    }
    out[in_len * 2] = '\0';
}

static int hex_nibble(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

int agent_hex_decode(const char *hex, uint8_t *out, size_t out_cap, size_t *out_len) {
    size_t n;
    size_t i;

    if (!hex || !out) {
        return AGENT_ERR_INVALID;
    }
    n = strlen(hex);
    if ((n % 2u) != 0u || n / 2u > out_cap) {
        return AGENT_ERR_INVALID;
    }
    for (i = 0; i < n; i += 2) {
        int hi = hex_nibble(hex[i]);
        int lo = hex_nibble(hex[i + 1]);
        if (hi < 0 || lo < 0) {
            return AGENT_ERR_INVALID;
        }
        out[i / 2] = (uint8_t)((hi << 4) | lo);
    }
    if (out_len) {
        *out_len = n / 2u;
    }
    return AGENT_OK;
}

int agent_hex_is_valid(const char *hex) {
    size_t n;
    size_t i;
    if (!hex) return 0;
    n = strlen(hex);
    if (n == 0 || (n % 2u) != 0u) return 0;
    for (i = 0; i < n; i++) {
        if (hex_nibble(hex[i]) < 0) return 0;
    }
    return 1;
}

void agent_auth_canonical(char *out, size_t cap,
                          const char *method, const char *path,
                          const char *device_id, const char *timestamp,
                          const char *nonce, const char *body, size_t body_len) {
    uint8_t digest[AGENT_SHA256_LEN];
    char body_hex[AGENT_SHA256_HEX_LEN];

    agent_sha256(body ? body : "", body_len, digest);
    agent_hex_encode(digest, sizeof(digest), body_hex);

    snprintf(out, cap, "%s\n%s\n%s\n%s\n%s\n%s",
             method ? method : "",
             path ? path : "",
             device_id ? device_id : "",
             timestamp ? timestamp : "",
             nonce ? nonce : "",
             body_hex);
}

int agent_auth_sign(const uint8_t *secret, size_t secret_len,
                    const char *method, const char *path,
                    const char *device_id, const char *timestamp,
                    const char *nonce, const char *body, size_t body_len,
                    char out_hex[AGENT_SHA256_HEX_LEN]) {
    char canonical[1024];
    uint8_t mac[AGENT_SHA256_LEN];

    if (!secret || secret_len == 0) {
        return AGENT_ERR_INVALID;
    }
    agent_auth_canonical(canonical, sizeof(canonical), method, path,
                         device_id, timestamp, nonce, body, body_len);
    agent_hmac_sha256(secret, secret_len, canonical, strlen(canonical), mac);
    agent_hex_encode(mac, sizeof(mac), out_hex);
    return AGENT_OK;
}

int agent_auth_signature_equal(const char *a, const char *b) {
    size_t i;
    unsigned diff = 0;
    if (!a || !b || strlen(a) != AGENT_SHA256_LEN * 2 || strlen(b) != AGENT_SHA256_LEN * 2) {
        return 0;
    }
    for (i = 0; i < AGENT_SHA256_LEN * 2; i++) {
        diff |= (unsigned)(a[i] ^ b[i]);
    }
    return diff == 0;
}

int agent_auth_timestamp_ok(int64_t now, int64_t ts, int64_t skew_sec) {
    int64_t delta;
    if (ts <= 0 || skew_sec < 0) {
        return 0;
    }
    delta = now - ts;
    if (delta < 0) delta = -delta;
    return delta <= skew_sec;
}
