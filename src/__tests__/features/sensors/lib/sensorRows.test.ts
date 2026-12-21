import { sessionSensorRows } from '@/features/sensors/lib/sensorRows';

describe('sessionSensorRows', () => {
  const strap = { id: 'strap-1', name: 'Chest strap', kinds: ['heartRate' as const] };
  const meter = { id: 'meter-1', name: 'Crank meter', kinds: ['power' as const] };
  const idleSamples = { heartrate: null, power: null, cadence: null };

  it('carries the link state, battery and signal bars', () => {
    const rows = sessionSensorRows({
      knownSensors: [strap, meter],
      connections: {
        'strap-1': {
          status: 'connected',
          name: strap.name,
          kinds: strap.kinds,
          batteryPercent: 64,
          rssi: -52,
        },
        'meter-1': { status: 'reconnecting', name: meter.name, kinds: meter.kinds, rssi: -90 },
      },
      activeSources: {},
      suppliedKinds: {},
      latestSensor: idleSamples,
    });

    expect(rows.map((r) => [r.state, r.batteryPercent, r.signal])).toEqual([
      ['connected', 64, 3],
      ['reconnecting', null, 1],
    ]);
  });

  it('shows a value only on the connected sensor the metric is recorded from', () => {
    const second = { id: 'strap-2', name: 'Arm band', kinds: ['heartRate' as const] };
    const rows = sessionSensorRows({
      knownSensors: [strap, second, meter],
      connections: {
        'strap-1': { status: 'connected', name: strap.name, kinds: strap.kinds },
        'strap-2': { status: 'connected', name: second.name, kinds: second.kinds },
        'meter-1': { status: 'noData', name: meter.name, kinds: meter.kinds },
      },
      activeSources: { heartRate: 'strap-1', power: 'meter-1', cadence: 'meter-1' },
      suppliedKinds: { 'meter-1': ['power', 'cadence'] },
      latestSensor: { heartrate: { value: 141 }, power: { value: 212 }, cadence: { value: 88 } },
    });

    expect(rows.map((r) => r.live)).toEqual([[{ kind: 'heartRate', value: 141 }], [], []]);
  });

  it('includes the cadence a power meter has been seen supplying', () => {
    const rows = sessionSensorRows({
      knownSensors: [meter],
      connections: { 'meter-1': { status: 'connected', name: meter.name, kinds: meter.kinds } },
      activeSources: { power: 'meter-1', cadence: 'meter-1' },
      suppliedKinds: { 'meter-1': ['power', 'cadence'] },
      latestSensor: { heartrate: null, power: { value: 212 }, cadence: { value: 88 } },
    });

    expect(rows[0].live).toEqual([
      { kind: 'power', value: 212 },
      { kind: 'cadence', value: 88 },
    ]);
  });
});
