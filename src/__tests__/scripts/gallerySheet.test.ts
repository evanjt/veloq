/**
 * Scenario: a capture run is pulled off a device and laid out for the design discussion, and an
 * attached phone that is nobody's test handset is among the devices.
 *
 * Expected behaviour: the device resolver never returns a phone that is neither an emulator nor a
 * listed test handset; the sheet carries one caption per cell with its source and shows a failed
 * cell's error in place.
 */
import { gallerySheet, type GalleryManifest } from '../../../scripts/lib/gallerySheet';
import { resolveDevice } from '../../../scripts/lib/galleryDevice';

describe('resolveDevice', () => {
  const phoneA = { serial: 'phone-a' };
  const phoneB = { serial: 'phone-b' };
  const emulator = { serial: 'emulator-5554' };

  it('refuses a phone that is not listed, requested or the only one attached', () => {
    expect(resolveDevice([phoneA], {}, ['phone-b'])).toHaveProperty('refusal');
    expect(resolveDevice([phoneA], { ANDROID_SERIAL: 'phone-a' }, [])).toHaveProperty('refusal');
  });

  it('refuses an unlisted phone even when an emulator is also attached and the phone is named', () => {
    expect(resolveDevice([phoneA, emulator], { ANDROID_SERIAL: 'phone-a' })).toHaveProperty(
      'refusal'
    );
  });

  it('returns an emulator or a listed handset', () => {
    expect(resolveDevice([emulator], {})).toEqual({ serial: 'emulator-5554' });
    expect(resolveDevice([phoneA, phoneB], { ANDROID_SERIAL: 'phone-b' }, ['phone-b'])).toEqual({
      serial: 'phone-b',
    });
    expect(resolveDevice([phoneA], { VELOQ_TEST_HANDSETS: 'phone-a' })).toEqual({
      serial: 'phone-a',
    });
  });

  it('refuses several devices with no choice, none attached and an unattached serial', () => {
    expect(resolveDevice([emulator, phoneB], {}, ['phone-b'])).toHaveProperty('refusal');
    expect(resolveDevice([], {})).toHaveProperty('refusal');
    expect(resolveDevice([emulator], { ANDROID_SERIAL: 'phone-b' })).toHaveProperty('refusal');
  });
});

describe('gallerySheet', () => {
  const cell = (id: string, locale: string, extra: object = {}) => ({
    file: `${id}__a__light__x1__${locale}.png`,
    id,
    variant: 'a',
    theme: 'light',
    scale: 1,
    locale,
    source: `src/shared/ui/${id}.tsx`,
    ...extra,
  });
  const manifest: GalleryManifest = {
    run: 'run-1',
    done: true,
    records: [
      cell('card', 'en-AU'),
      cell('card', 'de'),
      cell('badge', 'en-AU', { error: 'snapshot is blank' }),
      cell('badge', 'de'),
    ],
  };

  it('captions every cell with its source, shows the error and groups by entry', () => {
    const html = gallerySheet(manifest);
    expect(html.match(/<figcaption>/g)).toHaveLength(4);
    expect(html).toContain('source src/shared/ui/card.tsx');
    expect(html).toContain('source src/shared/ui/badge.tsx');
    expect(html).toContain('snapshot is blank');
    expect(html.match(/<section>/g)).toHaveLength(2);
    expect(html.indexOf('<h2>card</h2>')).toBeLessThan(html.indexOf('card__a__light__x1__de.png'));
    expect(html).toContain('data-locale="de"');
  });

  it('declares a device-width viewport in the head', () => {
    const html = gallerySheet({ run: 'r', done: true, records: manifest.records.slice(0, 2) });
    const head = html.slice(0, html.indexOf('<style>'));
    expect(head).toMatch(/<meta name="viewport" content="width=device-width, initial-scale=1">/);
  });

  it('keeps only the named entries', () => {
    const html = gallerySheet(manifest, ['badge']);
    expect(html).not.toContain('<h2>card</h2>');
    expect(html.match(/<figcaption>/g)).toHaveLength(2);
  });
});

describe('gallerySheet annotated toggle', () => {
  const record = {
    file: 'a__v__light__x1__en-AU.png',
    id: 'a',
    variant: 'v',
    theme: 'light',
    scale: 1,
    locale: 'en-AU',
    source: 'src/a.tsx',
  };

  it('offers the annotated view and links the second PNG for a cell that has one', () => {
    const html = gallerySheet({
      run: 'r',
      done: true,
      records: [{ ...record, annotatedFile: 'a__v__light__x1__en-AU__annotated.png' }],
    });
    expect(html).toContain('a__v__light__x1__en-AU__annotated.png');
    expect(html).toContain('showAnnotated(');
  });

  it('offers no annotated toggle when no cell has a second PNG', () => {
    const html = gallerySheet({ run: 'r', done: true, records: [record] });
    expect(html).not.toContain('showAnnotated(');
  });
});
