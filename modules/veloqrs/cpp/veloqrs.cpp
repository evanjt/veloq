#include "veloqrs.h"
#include "generated/veloqrs.hpp"
#include <jsi/hermes-interfaces.h>

namespace veloqrs {
	using namespace facebook;

	// Hermes caches the zone offset and never reads it again unless the host says the zone
	// moved. This installs the one function JavaScript calls to say so; it runs on the
	// JavaScript thread and does nothing on a runtime that is not Hermes.
	void installTimezoneReset(jsi::Runtime &runtime) {
		auto name = jsi::PropNameID::forAscii(runtime, "__veloqResetTimezoneCache");
		auto reset = jsi::Function::createFromHostFunction(
			runtime, name, 0,
			[](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
				if (auto *runtimeApi = jsi::castInterface<facebook::hermes::IHermes>(&rt)) {
					runtimeApi->resetTimezoneCache();
				}
				return jsi::Value::undefined();
			});
		runtime.global().setProperty(runtime, name, reset);
	}

	uint8_t installRustCrate(jsi::Runtime &runtime, std::shared_ptr<react::CallInvoker> callInvoker) {
		NativeVeloqrs::registerModule(runtime, callInvoker);
		installTimezoneReset(runtime);
		return true;
	}

	uint8_t cleanupRustCrate(jsi::Runtime &runtime) {
		return true;
	}
}