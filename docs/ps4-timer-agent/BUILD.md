# Build — Shift PS4 Timer Agent

## 1. المتطلبات

| الأداة | الإصدار/الملاحظة |
|---|---|
| Linux أو WSL2 أو Docker | البناء لا يعمل على Windows native |
| OpenOrbis PS4 Toolchain | إصدار حديث يحتوي `clang`, `ld.lld`, `create-fself` |
| GoldHEN Plugins SDK | مبني، ويحتوي `include/` و`build/crtprx.o` |
| `clang` + `ld.lld` | يأتيان مع Toolchain عادة |
| Node.js >= 22.18 | للـ Bridge واختباراته فقط |

## 2. تجهيز OpenOrbis

```bash
git clone --depth 1 https://github.com/OpenOrbis/OpenOrbis-PS4-Toolchain.git
cd OpenOrbis-PS4-Toolchain
# اتبع README/docker لبناء الـ toolchain، أو استخدم الإصدار الجاهز
export OO_PS4_TOOLCHAIN=/opt/ps4-openorbis
```

تأكد من وجود:

```bash
ls "$OO_PS4_TOOLCHAIN/bin/linux/create-fself"
ls "$OO_PS4_TOOLCHAIN/lib/libSceNet.a"
ls "$OO_PS4_TOOLCHAIN/link.x"
```

## 3. تجهيز GoldHEN Plugins SDK

```bash
git clone --depth 1 https://github.com/GoldHEN/GoldHEN_Plugins_SDK.git
cd GoldHEN_Plugins_SDK
make          # ينتج build/crtprx.o و libGoldHEN_Hook.a
export GOLDHEN_SDK="$PWD"
```

إن لم يوجد `build/crtprx.o`، ابنِه:

```bash
clang --target=x86_64-pc-freebsd12-elf -fPIC -c crt/crtprx.c \
  -o build/crtprx.o -isysroot "$OO_PS4_TOOLCHAIN" \
  -isystem "$OO_PS4_TOOLCHAIN/include"
```

## 4. بناء PRX

من جذر `ps4-timer-agent/`:

```bash
export OO_PS4_TOOLCHAIN=/opt/ps4-openorbis
export GOLDHEN_SDK=/opt/GoldHEN_Plugins_SDK

make              # release
make DEBUG=1      # مع رموز تصحيح وأسطر سجل
make clean
```

الناتج:

```
build/shift_timer_agent_final.prx   # انسخه إلى PS4
build/shift_timer_agent_final.elf   # وسيط للتصحيح
```

### 4.1 ما يفعله الـ Makefile

1. يجمع `core/*.c` و`prx/*.c` بـ:
   ```
   --target=x86_64-pc-freebsd12-elf -fPIC -funwind-tables
   -isysroot $OO_PS4_TOOLCHAIN -isystem $OO_PS4_TOOLCHAIN/include
   -I$GOLDHEN_SDK/include -Iinclude -Iprx
   ```
2. يربط مع `build/crtprx.o` و:
   ```
   -lSceLibcInternal -lGoldHEN_Hook -lkernel -lSceSysmodule
   -lSceNet -lSceMsgDialog -lSceCommonDialog -lSceSystemService
   ```
3. يحوّل ELF إلى PRX عبر `create-fself --paid 0x3800000000000011`.

### 4.2 بناء يدوي بدون Makefile

```bash
OUT=build/manual && mkdir -p "$OUT"
for f in core/*.c prx/*.c; do
  clang --target=x86_64-pc-freebsd12-elf -fPIC -funwind-tables -O2 \
    -isysroot "$OO_PS4_TOOLCHAIN" -isystem "$OO_PS4_TOOLCHAIN/include" \
    -I"$GOLDHEN_SDK/include" -Iinclude -Iprx -c "$f" -o "$OUT/$(basename "$f" .c).o"
done

ld.lld "$GOLDHEN_SDK/build/crtprx.o" "$OUT"/*.o -o "$OUT/agent.elf" \
  -m elf_x86_64 -pie --script "$OO_PS4_TOOLCHAIN/link.x" -e _init \
  --eh-frame-hdr -L"$OO_PS4_TOOLCHAIN/lib" -L"$GOLDHEN_SDK" \
  -lSceLibcInternal -lGoldHEN_Hook -lkernel -lSceSysmodule \
  -lSceNet -lSceMsgDialog -lSceCommonDialog -lSceSystemService

"$OO_PS4_TOOLCHAIN/bin/linux/create-fself" \
  -in="$OUT/agent.elf" -out="$OUT/agent.oelf" \
  --lib="$OUT/agent.prx" --paid 0x3800000000000011
```

## 5. اختبارات ما قبل البناء

### 5.1 منطق الوكيل على المضيف

```bash
make -f Makefile.host test
# المتوقع: 275 checks, 0 failures
```

يبني `core/` + `prx/agent_loop.c` + `tests/*` بمترجم عادي. لا يحتاج PS4 SDK.

### 5.2 Bridge

```bash
node --test bridge/test/bridge.test.mjs
# المتوقع: 10 pass
```

### 5.3 فحص نحوي لطبقة Orbis

إن لم يتوفر Toolchain، يمكن فحص `prx/platform_ps4.c`, `net_ps4.c`,
`store_ps4.c`, `ui_ps4.c`, `main.c` مقابل رؤوس Orbis حقيقية:

```bash
clang -std=c11 -fsyntax-only -Iinclude -Iprx -I"$OO_PS4_TOOLCHAIN/include" \
  prx/*.c
```

## 6. استكشاف الأخطاء

| الخطأ | السبب/الحل |
|---|---|
| `OO_PS4_TOOLCHAIN is not set` | صدّر المتغير |
| `missing .../crtprx.o` | ابنِ GoldHEN SDK أو مرّر `CRTPRX=/path/crtprx.o` |
| `cannot find -lSceNet` | الـ stub غير موجود في `$OO_PS4_TOOLCHAIN/lib` |
| `unknown target x86_64-pc-freebsd12-elf` | تستخدم clang النظام بدل clang الـ toolchain |
| `create-fself: not found` | استخدم `bin/linux/create-fself` أو `bin/macos` |
| `undefined reference to sceMsgDialogOpen` | أضف `-lSceMsgDialog -lSceCommonDialog` |
| تحذير `-Wimplicit-enum-enum-cast` | استخدم `sceSysmoduleLoadModuleInternal` للمعرّفات الداخلية |

## 7. نظافة المستودع

`.gitignore` الجذري يتجاهل `build/` و`node_modules/`. لا ترفع `agent.conf`
الحقيقي (يحتوي المفتاح السري) إلى Git.
