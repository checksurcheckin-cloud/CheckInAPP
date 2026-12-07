import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateSelfTimeEntryDto } from './create-self-time-entry.dto';

const check = (body: object) => validate(plainToInstance(CreateSelfTimeEntryDto, body));

describe('CreateSelfTimeEntryDto', () => {
  it('accepts a gps entry with a position', async () => {
    expect(await check({ type: 'clock_in', source: 'gps', geoLat: 50.85, geoLng: 4.35 })).toHaveLength(0);
  });

  // L'ancien chemin n'exigeait qu'un deviceId : l'employé pouvait pointer de
  // chez lui, enregistré comme un scan sur place.
  it('refuses the old qr_scan_own_phone path', async () => {
    const errors = await check({ type: 'clock_in', source: 'qr_scan_own_phone', deviceId: '0b6f2d8e-4c1a-4f0e-9d7b-2a3c4e5f6a7b' });
    expect(errors.map((e) => e.property)).toContain('source');
  });

  it('refuses a gps entry without a position', async () => {
    const errors = await check({ type: 'clock_in', source: 'gps' });
    expect(errors.map((e) => e.property)).toEqual(expect.arrayContaining(['geoLat', 'geoLng']));
  });
});
