import { describe, expect, it } from 'vitest';
import { parseLpa } from '@yatrahyve/shared';
import { htmlSteps, mapInstructions, mapOrder, mapOrderRefusal, mapPackages, mapUsage, nextPage, packageKind } from '../../src/integrations/esim/airalo/airalo.mapper';

/** Airalo partner API v2 → our eSIM contract (6.2). Fixtures follow the shapes in Airalo's published docs. */

const packagesPage = {
  data: [
    {
      slug: 'thailand',
      country_code: 'TH',
      title: 'Thailand',
      operators: [
        {
          title: 'Dtac',
          is_kyc_verify: false,
          rechargeability: true,
          coverages: [{ name: 'TH', code: 'TH', networks: [{ name: 'DTAC', types: ['4G', '5G'] }] }],
          packages: [
            { id: 'dtac-7days-1gb', type: 'sim', title: '1 GB - 7 Days', data: '1 GB', amount: 1024, day: 7, is_unlimited: false, voice: null, text: null, prices: { net_price: { USD: 3.6 }, recommended_retail_price: { USD: 4.5 } } },
            { id: 'dtac-unl', type: 'sim', title: 'Unlimited - 10 Days', data: 'Unlimited', amount: 0, day: 10, is_unlimited: true, is_fair_usage_policy: true, fair_usage_policy: '2 GB/day then 1 Mbps', prices: { net_price: { USD: 18 } } },
            { id: 'dtac-topup', type: 'topup', title: 'Top-up', amount: 1024, day: 7, prices: { net_price: { USD: 3 } } },
            { id: 'broken', type: 'sim', title: 'No price', amount: 1024, day: 7 },
          ],
        },
      ],
    },
    {
      slug: 'asialink',
      country_code: '',
      title: 'Asia',
      operators: [
        {
          title: 'Asialink',
          countries: [{ country_code: 'TH' }, { country_code: 'MY' }, { country_code: 'SG' }],
          packages: [{ id: 'asialink-7days-1gb', type: 'sim', amount: 1024, day: 7, prices: { net_price: { USD: 5 } } }],
        },
      ],
    },
    { slug: 'world', title: 'Discover Global', operators: [{ title: 'Discover', countries: [{ country_code: 'US' }], packages: [{ id: 'discover-30d-5gb', type: 'sim', amount: 5120, day: 30, prices: { net_price: { USD: 25 } } }] }] },
  ],
  meta: { current_page: 1, last_page: 2 },
};

const order = {
  id: 9666,
  code: '20230419-009666',
  currency: 'USD',
  package_id: 'dtac-7days-1gb',
  quantity: 2,
  description: 'YH-ABC-1',
  price: 7.2,
  qrcode_installation: '<p><ol><li>Go to <b>Settings</b></li><li>Tap &quot;Add eSIM&quot;</li></ol></p>',
  manual_installation: '<ol><li>Enter the SM-DP+ address</li></ol>',
  installation_guides: { en: 'https://www.airalo.com/help/getting-started-with-airalo' },
  sims: [
    { iccid: '89340000000000001', lpa: 'lpa.airalo.com', matching_id: 'TEST-1', qrcode: 'LPA:1$lpa.airalo.com$TEST-1', apn_value: 'internet', is_roaming: true, direct_apple_installation_url: 'https://esimsetup.apple.com/esim_qrcode_provisioning?carddata=LPA:1$lpa.airalo.com$TEST-1' },
    { iccid: '89340000000000002', lpa: 'lpa.airalo.com', matching_id: 'TEST-2' },
  ],
};

describe('Airalo mapper (6.2)', () => {
  it('maps packages: countries, regions and global; skips top-ups and anything unpriced', () => {
    const c = mapPackages(packagesPage);
    expect(c.packages.map((p) => p.packageId)).toEqual(['dtac-7days-1gb', 'dtac-unl', 'asialink-7days-1gb', 'discover-30d-5gb']);
    expect(c.droppedItems).toBe(1);
    expect(c.packages[0]).toMatchObject({ kind: 'LOCAL', destination: 'TH', destinationName: 'Thailand', countries: ['TH'], operatorName: 'Dtac', dataMb: 1024, dataLabel: '1 GB', validityDays: 7, price: 3.6, retailPrice: 4.5, currency: 'USD', rechargeable: true, kyc: false });
    expect(c.packages[0].networks).toEqual([{ country: 'TH', name: 'DTAC', types: ['4G', '5G'] }]);
    expect(c.packages[1]).toMatchObject({ unlimited: true, dataMb: null, fairUsage: '2 GB/day then 1 Mbps' });
    expect(c.packages[2]).toMatchObject({ kind: 'REGIONAL', destination: 'asialink', countries: ['TH', 'MY', 'SG'] });
    expect(c.packages[3]).toMatchObject({ kind: 'GLOBAL', destination: 'world' });
    expect(packageKind(null, 'europe')).toBe('REGIONAL');
  });

  it('pages until the last page', () => {
    expect(nextPage(packagesPage)).toBe(2);
    expect(nextPage({ meta: { current_page: 2, last_page: 2 } })).toBeNull();
    expect(nextPage({ links: { next: 'x' }, meta: {} })).toBe(2);
    expect(nextPage({})).toBeNull();
  });

  it('maps an order; one missing an eSIM is not delivered', () => {
    const r = mapOrder(order, 2);
    expect(r).toMatchObject({ outcome: 'DELIVERED', orderId: '9666', orderCode: '20230419-009666', charged: 7.2, currency: 'USD' });
    expect(r.sims).toEqual([
      { iccid: '89340000000000001', lpa: 'LPA:1$lpa.airalo.com$TEST-1', appleInstallUrl: expect.stringContaining('esimsetup.apple.com'), androidInstallUrl: null },
      // Built from lpa + matching_id when there is no qrcode.
      { iccid: '89340000000000002', lpa: 'LPA:1$lpa.airalo.com$TEST-2', appleInstallUrl: null, androidInstallUrl: null },
    ]);
    expect(r.installation).toMatchObject({ qrSteps: ['Go to Settings', 'Tap "Add eSIM"'], manualSteps: ['Enter the SM-DP+ address'], apn: 'internet', roaming: true, guideUrl: expect.stringContaining('airalo.com') });
    expect(mapOrder({ ...order, sims: [order.sims[0]] }, 2)).toMatchObject({ outcome: 'PENDING' });
    expect(parseLpa(r.sims[0].lpa)).toEqual({ smdpAddress: 'lpa.airalo.com', activationCode: 'TEST-1' });
  });

  it('tells a permanent refusal from one worth retrying', () => {
    expect(mapOrderRefusal(422, { data: { package_id: 'The selected package is invalid.' }, meta: { message: 'the parameter is invalid' } })).toMatchObject({ outcome: 'FAILED', retryable: false, message: expect.stringContaining('package is invalid') });
    expect(mapOrderRefusal(422, { data: { quantity: 'The requested quantity is not available.' }, meta: { message: 'the parameter is invalid' } }).retryable).toBe(true);
    expect(mapOrderRefusal(422, { reason: 'Insufficient credit' }).retryable).toBe(true);
    expect(mapOrderRefusal(400, null).message).toBe('HTTP 400');
  });

  it('maps installation instructions and usage', () => {
    const ins = mapInstructions({
      data: {
        instructions: {
          ios: [
            {
              installation_via_qr_code: { steps: { '2': 'Scan the QR code', '1': 'Open Settings' } },
              installation_manual: { steps: { '1': 'Type the code' } },
              network_setup: { steps: { '1': 'Turn on Data Roaming' }, apn_value: 'globaldata', is_roaming: true },
            },
          ],
        },
      },
    });
    expect(ins).toEqual({ qrSteps: ['Open Settings', 'Scan the QR code'], manualSteps: ['Type the code'], networkSteps: ['Turn on Data Roaming'], apn: 'globaldata', roaming: true, guideUrl: null });
    expect(mapInstructions({ data: {} })).toBeNull();

    expect(mapUsage({ data: { remaining: 512, total: 1024, expired_at: '2026-12-20 10:00:00', is_unlimited: false, status: 'ACTIVE' } })).toEqual({ status: 'ACTIVE', totalMb: 1024, remainingMb: 512, unlimited: false, expiresAt: '2026-12-20T10:00:00.000Z' });
    expect(mapUsage({ data: { status: 'weird', expired_at: 'not a date' } })).toMatchObject({ status: 'UNKNOWN', expiresAt: null });
    expect(htmlSteps('Line one<br>Line &amp; two')).toEqual(['Line one', 'Line & two']);
  });
});
