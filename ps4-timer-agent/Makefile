# Shift PS4 Timer Agent - GoldHEN plugin build.
#
# Runs on Linux, WSL or the OpenOrbis Docker image. Native Windows make is not
# supported because the toolchain is an ELF cross compiler.
#
# Required environment:
#   OO_PS4_TOOLCHAIN  OpenOrbis toolchain root (bin/, lib/, include/, link.x)
#   GOLDHEN_SDK       GoldHEN Plugins SDK root  (include/, build/crtprx.o)
#
# Output:
#   build/shift_timer_agent.prx   <- install this on the console
#   build/shift_timer_agent.elf   <- intermediate, keep for debugging

TARGET_NAME ?= shift_timer_agent
BUILD_TYPE  ?= _final

DEBUG_FLAGS := -D__FINAL__=1
ifeq ($(DEBUG),1)
    DEBUG_FLAGS := -D__FINAL__=0 -g
    BUILD_TYPE  := _debug
endif

TOOLCHAIN ?= $(OO_PS4_TOOLCHAIN)
GH_SDK    ?= $(GOLDHEN_SDK)
CRTPRX    ?= $(GH_SDK)/build/crtprx.o

BUILD_DIR := build
INTDIR    := $(BUILD_DIR)/obj
TARGET    := $(BUILD_DIR)/$(TARGET_NAME)$(BUILD_TYPE)
ELF       := $(TARGET).elf
PRX       := $(TARGET).prx

CORE_SRC := $(wildcard core/*.c)
PRX_SRC  := $(wildcard prx/*.c)
SRC      := $(CORE_SRC) $(PRX_SRC)
OBJS     := $(patsubst %.c,$(INTDIR)/%.o,$(SRC))

EXTRAFLAGS := $(DEBUG_FLAGS) -Wall -Wextra -Wno-unused-parameter

CFLAGS := --target=x86_64-pc-freebsd12-elf -fPIC -funwind-tables -c \
          $(EXTRAFLAGS) -O2 \
          -isysroot $(TOOLCHAIN) -isystem $(TOOLCHAIN)/include \
          -I$(GH_SDK)/include -Iinclude -Iprx

LIBS := -lSceLibcInternal -lGoldHEN_Hook -lkernel -lSceSysmodule \
        -lSceNet -lSceMsgDialog -lSceCommonDialog -lSceSystemService

LDFLAGS := -m elf_x86_64 -pie --script $(TOOLCHAIN)/link.x -e _init \
           --eh-frame-hdr -L$(TOOLCHAIN)/lib -L$(GH_SDK) $(LIBS)

CC := clang
LD := ld.lld

UNAME_S := $(shell uname -s)
ifeq ($(UNAME_S),Darwin)
    CC := /usr/local/opt/llvm/bin/clang
    LD := /usr/local/opt/llvm/bin/ld.lld
    CDIR := macos
else
    CDIR := linux
endif

CREATE_FSELF := $(TOOLCHAIN)/bin/$(CDIR)/create-fself

.PHONY: all clean check-env
.DEFAULT_GOAL := all

all: check-env $(PRX)

check-env:
	@test -n "$(TOOLCHAIN)" || (echo "OO_PS4_TOOLCHAIN is not set" && false)
	@test -d "$(TOOLCHAIN)" || (echo "toolchain not found: $(TOOLCHAIN)" && false)
	@test -n "$(GH_SDK)" || (echo "GOLDHEN_SDK is not set" && false)
	@test -f "$(CRTPRX)" || (echo "missing $(CRTPRX) (build the GoldHEN SDK first)" && false)

$(PRX): $(ELF)
	$(CREATE_FSELF) -in=$(ELF) -out=$(TARGET).oelf --lib=$(PRX) --paid 0x3800000000000011

$(ELF): $(OBJS) $(CRTPRX)
	$(LD) $(CRTPRX) $(OBJS) -o $(ELF) $(LDFLAGS)

$(INTDIR)/%.o: %.c
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -o $@ $<

clean:
	rm -rf $(BUILD_DIR)

# Convenience: build and run the portable host suite on this machine.
host-test:
	$(MAKE) -f Makefile.host test
