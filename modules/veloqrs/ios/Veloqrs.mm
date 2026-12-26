// Custom iOS TurboModule implementation for veloqrs
// This file is preserved by the build system - do not let uniffi-bindgen overwrite it
#import "Veloqrs.h"
#import <React/RCTInvalidating.h>
#import <React/RCTBridgeModule.h>

extern "C" void veloq_runtime_torn_down(void);

#ifdef RCT_NEW_ARCH_ENABLED
#import <React/RCTBridge+Private.h>
#import <ReactCommon/RCTTurboModule.h>
#import <jsi/jsi.h>

namespace facebook::react {

class JSI_EXPORT VeloqrsTurboModule : public TurboModule {
public:
    VeloqrsTurboModule(std::shared_ptr<CallInvoker> jsInvoker)
        : TurboModule("Veloqrs", jsInvoker), jsInvoker_(jsInvoker) {}

    jsi::Value get(jsi::Runtime &rt, const jsi::PropNameID &name) override {
        std::string propName = name.utf8(rt);

        if (propName == "installRustCrate") {
            return jsi::Function::createFromHostFunction(
                rt,
                name,
                0,
                [this](jsi::Runtime &rt,
                       const jsi::Value &thisVal,
                       const jsi::Value *args,
                       size_t count) -> jsi::Value {
                    uint8_t result = veloqrs::installRustCrate(rt, jsInvoker_);
                    return jsi::Value(static_cast<int>(result));
                });
        }

        if (propName == "cleanupRustCrate") {
            return jsi::Function::createFromHostFunction(
                rt,
                name,
                0,
                [](jsi::Runtime &rt,
                   const jsi::Value &thisVal,
                   const jsi::Value *args,
                   size_t count) -> jsi::Value {
                    uint8_t result = veloqrs::cleanupRustCrate(rt);
                    return jsi::Value(static_cast<int>(result));
                });
        }

        return jsi::Value::undefined();
    }

private:
    std::shared_ptr<CallInvoker> jsInvoker_;
};

} // namespace facebook::react
#endif

@interface Veloqrs () <RCTInvalidating>
@end

@implementation Veloqrs {
    id _zoneObserver;
}
RCT_EXPORT_MODULE()

@synthesize callableJSModules = _callableJSModules;

// Tells JavaScript the system zone moved, so it resets its cached offset.
- (void)setCallableJSModules:(RCTCallableJSModules *)callableJSModules
{
    _callableJSModules = callableJSModules;
    if (_zoneObserver != nil) return;
    __weak Veloqrs *weakSelf = self;
    _zoneObserver = [[NSNotificationCenter defaultCenter]
        addObserverForName:NSSystemTimeZoneDidChangeNotification
                    object:nil
                     queue:nil
                usingBlock:^(NSNotification *note) {
                    // Foundation caches the zone too, so it is dropped before JavaScript reads.
                    [NSTimeZone resetSystemTimeZone];
                    [weakSelf.callableJSModules invokeModule:@"RCTDeviceEventEmitter"
                                                      method:@"emit"
                                                    withArgs:@[ @"veloqTimezoneChanged" ]];
                }];
}

// The engine outlives the JavaScript runtime, and a reload frees the runtime
// without running clearObserver, so the observer it registered is let go
// here, before the next runtime installs its own.
- (void)invalidate
{
    if (_zoneObserver != nil) {
        [[NSNotificationCenter defaultCenter] removeObserver:_zoneObserver];
        _zoneObserver = nil;
    }
    veloq_runtime_torn_down();
}

#ifdef RCT_NEW_ARCH_ENABLED
- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
    return std::make_shared<facebook::react::VeloqrsTurboModule>(params.jsInvoker);
}
#endif

@end
