#ifndef VELOQRS_H
#define VELOQRS_H
#include <cstdint>
#include <jsi/jsi.h>
#include <ReactCommon/CallInvoker.h>

namespace veloqrs {
  using namespace facebook;

  uint8_t installRustCrate(jsi::Runtime &runtime, std::shared_ptr<react::CallInvoker> callInvoker);
  void installTimezoneReset(jsi::Runtime &runtime);
  uint8_t cleanupRustCrate(jsi::Runtime &runtime);
}

#endif /* VELOQRS_H */