import { describe, expect, it } from 'vitest';
import { explicitError, mapFlightStatus, mapIssue, mapReserve, mapSearch, mapSectors, toHHmm } from '../../src/integrations/airlines/buddha-air/buddha-air.mapper';
import { calculateNetFare } from '../../src/modules/fares/fare-calculator';
import { ticketIndexFor } from '../../src/modules/tickets/ticketing.service';
import type { SearchQuery } from '../../src/integrations/airlines/types';

const airline = { code: 'U4', name: 'Buddha Air', provider: 'buddha-air' };
const q: SearchQuery = { origin: 'KTM', destination: 'PKR', departureDate: '2026-12-20', tripType: 'ONE_WAY', nationality: 'NP', adults: 1, children: 0 };

describe('Buddha Air mapper', () => {
  it('writes the airline’s capitalised sector names in title case', () => {
    expect(mapSectors({ payload: [{ code: 'PKR', name: 'POKHARA' }, { code: 'RUK', name: 'RUKUM (WEST)' }, { code: 'KTM', name: 'Kathmandu' }, { code: 'XYZ', name: 'XYZ' }] }).map((s) => s.name)).toEqual(['Pokhara', 'Rukum (West)', 'Kathmandu', 'XYZ']);
  });

  it('maps sectors from several plausible shapes', () => {
    expect(mapSectors({ data: [{ sector_code: 'ktm', sector_name: 'Kathmandu' }] })).toEqual([{ code: 'KTM', name: 'Kathmandu', city: null, country: null }]);
    expect(mapSectors(['KTM', 'PKR']).map((s) => s.code)).toEqual(['KTM', 'PKR']);
    expect(mapSectors({ KTM: 'Kathmandu' })[0].name).toBe('Kathmandu');
    expect(mapSectors({ data: [{ code: 'not a code' }] })).toEqual([]);
  });

  it('maps a complete offer', () => {
    const r = mapSearch(
      {
        data: [
          {
            flight_search_id: 'abc',
            flight_no: 'U4 601',
            sector_from: 'KTM',
            sector_to: 'PKR',
            flight_date: '2026-12-20',
            departure_time: '07:00 AM',
            arrival_time: '07:25',
            fare_charge: '4,000',
            surcharge: 2000,
            psc: 500,
            available_seats: 9,
            refundable: 'Y',
          },
        ],
      },
      q,
      airline,
    );
    expect(r.dropped).toBe(0);
    expect(r.offers[0]).toMatchObject({
      providerOfferId: 'abc',
      flightNumber: 'U4 601',
      direction: 'OUTBOUND',
      departureTime: '07:00',
      durationMinutes: 25,
      refundable: true,
      fares: [{ paxType: 'ADULT', fareCharge: 4000, surcharge: 2000, psc: 500 }],
    });
  });

  it('drops offers with missing fare components instead of guessing', () => {
    const r = mapSearch({ data: [{ flight_search_id: 'x', flight_no: 'U4 1', fare_charge: 4000 }] }, q, airline);
    expect(r.offers).toHaveLength(0);
    expect(r.dropped).toBe(1);
    expect(r.reasons[0]).toMatch(/fare components/);
  });

  it('drops offers without a child fare when children are searched', () => {
    const r = mapSearch(
      { data: [{ flight_search_id: 'x', flight_no: 'U4 1', fare_charge: 4000, surcharge: 0, psc: 500 }] },
      { ...q, children: 1 },
      airline,
    );
    expect(r.offers).toHaveLength(0);
  });

  it('skips flights without enough seats and offers for the wrong sector', () => {
    const base = { flight_no: 'U4 1', fare_charge: 1, surcharge: 0, psc: 0 };
    const r = mapSearch(
      { data: [{ ...base, flight_search_id: 'a', available_seats: 0 }, { ...base, flight_search_id: 'b', sector_from: 'BDP', sector_to: 'KTM' }] },
      q,
      airline,
    );
    expect(r.offers).toHaveLength(0);
  });

  it('assigns direction on round trips', () => {
    const r = mapSearch(
      {
        data: {
          outbound: [{ flight_search_id: 'o', flight_no: 'U4 1', sector_from: 'KTM', sector_to: 'PKR', fare_charge: 1, surcharge: 0, psc: 0 }],
          inbound: [{ flight_search_id: 'i', flight_no: 'U4 2', sector_from: 'PKR', sector_to: 'KTM', fare_charge: 1, surcharge: 0, psc: 0 }],
        },
      },
      { ...q, tripType: 'ROUND_TRIP', returnDate: '2026-12-25' },
      airline,
    );
    expect(r.offers.map((o) => [o.providerOfferId, o.direction, o.departureDate])).toEqual([
      ['o', 'OUTBOUND', '2026-12-20'],
      ['i', 'INBOUND', '2026-12-25'],
    ]);
  });

  // Shapes observed in the UAT sandbox.
  const fare = {
    fare_charge: 3645, surcharge: 1795, child_fare_charge: 2442.15, child_surcharge: 1795, discount: 0, child_discount: 0,
    psc: 500, vat: 673.65, child_vat: 528.35, gst: 0, child_gst: 0, commission_amt: 258.07, child_commission_amt: 172.9,
    net_fare: 6355.58, child_net_fare: 5092.6, currency: 'NPR',
  };
  const flight = {
    flight_search_id: 'f1', flight_date: '2026-12-20', flight_no: '601', class_code: 'Y', departure_city: 'KATHMANDU',
    flight_time: '06:50:00', arrival_city: 'POKHARA', arrival_time: '07:15:00', sector_pair: 'KTM-PKR', air_fare: [fare],
    baggage: 25, refund: true, cancellation_before_24: '10%', cancellation_after_24: '33%',
  };
  const envelope = (payload: unknown) => ({ payload, code: 200, success: true, message: 'Success.' });
  const search = (...outbound: unknown[]) => envelope({ outbound_flights: outbound, inbound_flights: [] });

  it('maps the sandbox sector list', () => {
    expect(mapSectors(envelope([{ name: 'BHADRAPUR', code: 'BDP' }]))).toEqual([{ code: 'BDP', name: 'Bhadrapur', city: null, country: null }]);
  });

  it('maps a sandbox offer with adult and child fares from one air_fare entry', () => {
    const r = mapSearch(search(flight), { ...q, children: 1 }, airline);
    expect(r.dropped).toBe(0);
    expect(r.offers[0]).toMatchObject({
      flightNumber: '601', origin: 'KTM', destination: 'PKR', direction: 'OUTBOUND', departureTime: '06:50', arrivalTime: '07:15',
      durationMinutes: 25, fareClass: 'Y', refundable: true, baggage: '25 kg', currency: 'NPR',
      fares: [
        { paxType: 'ADULT', fareCharge: 3645, surcharge: 1795, psc: 500, taxRegime: 'VAT' },
        { paxType: 'CHILD', fareCharge: 2442.15, surcharge: 1795, psc: 500, taxRegime: 'VAT' },
      ],
      conditions: ['Cancellation more than 24 hours before departure: 10% charge.', 'Cancellation within 24 hours before departure: 33% charge.'],
    });
  });

  it('reproduces the airline net fare from the mapped components', () => {
    const [adult, child] = mapSearch(search(flight), { ...q, children: 1 }, airline).offers[0].fares;
    const net = (f: typeof adult, commission: number) =>
      calculateNetFare({ ...f, commission, taxRegime: f.taxRegime!, isAvtFare: false }).netFare;
    expect(net(adult, fare.commission_amt)).toBe(fare.net_fare);
    expect(net(child, fare.child_commission_amt)).toBe(fare.child_net_fare);
  });

  it('keeps USD fares in USD and drops other currencies', () => {
    const inCurrency = (currency: string) => mapSearch(search({ ...flight, air_fare: [{ ...fare, currency }] }), q, airline);
    expect(inCurrency('USD').offers[0].currency).toBe('USD');
    expect(inCurrency('EUR').offers).toHaveLength(0);
    expect(inCurrency('EUR').reasons[0]).toBe('unsupported fare currency EUR');
  });

  it('reads a hold expiry without a zone as Nepal time', () => {
    const r = mapReserve({ payload: { pnr: 'Q3JMEH', ttl: '2026-12-08T10:11:25.087530', booking_status: 'OK' }, success: true });
    expect(r.pnr).toBe('Q3JMEH');
    expect(r.holdExpiresAt?.toISOString()).toBe('2026-12-08T04:26:25.087Z');
  });

  it('drops a flight with several air_fare entries', () => {
    expect(mapSearch(search({ ...flight, air_fare: [fare, fare] }), q, airline).dropped).toBe(1);
  });

  it('maps sandbox flight status', () => {
    const row = { flight_no: '601', departure: 'KATHMANDU', arrival: 'POKHARA', flight_time: '06:50', revised_time: '07:10', flight_status: null, flight_remarks: 'Delayed' };
    expect(mapFlightStatus(envelope([row]))).toEqual([{ flightNumber: '601', status: null, scheduledDeparture: '06:50', estimatedDeparture: '07:10', remarks: 'Delayed' }]);
  });

  it('maps a sandbox issue response and matches each ticket to its passenger by name', () => {
    const row = (name: string, ticket_no: string) => ({ pnr: 'CI6Y2C', name, pax_type: 'ADULT', flight_no: '601', sector_pair: 'KTM-PKR', ticket_no });
    const r = mapIssue(envelope([row('SITA RAI', '30170605'), row('TEST PASSENGER', '30170604')]));
    expect(r).toMatchObject({ outcome: 'ISSUED', pnr: 'CI6Y2C' });
    expect(ticketIndexFor(r.tickets, { firstName: 'TEST', lastName: 'PASSENGER' }, '601')).toBe(1);
    expect(ticketIndexFor(r.tickets, { firstName: 'SITA', lastName: 'RAI' }, '601')).toBe(0);
    expect(ticketIndexFor(r.tickets, { firstName: 'HARI', lastName: 'THAPA' }, '601')).toBe(-1);
  });

  it('detects explicit error envelopes', () => {
    expect(explicitError({ status: false, message: 'Bad creds' })).toBe('Bad creds');
    expect(explicitError({ success: false, errors: [{ message: 'a' }, 'b'] })).toBe('a; b');
    expect(explicitError({ status: true, data: [] })).toBeNull();
  });

  it('does NOT treat a PNR alone as an issued ticket', () => {
    expect(mapIssue({ data: { pnr: 'ABC123' } }).outcome).toBe('PENDING');
    expect(mapIssue({ status: true, data: { pnr: 'ABC123' } }).outcome).toBe('ISSUED');
    expect(mapIssue({ data: { pnr: 'ABC123', passengers: [{ first_name: 'A', last_name: 'B', ticket_no: '123' }] } }).outcome).toBe('ISSUED');
    expect(mapIssue({ status: false, message: 'Insufficient balance' })).toMatchObject({ outcome: 'FAILED', message: 'Insufficient balance' });
    expect(mapIssue({ status: true }).outcome).toBe('PENDING'); // success without PNR is not enough
  });

  it('reads hold expiry when present', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    expect(mapReserve({ data: { hold_expiry: '2026-12-01T00:15:00Z' } }, now).holdExpiresAt?.toISOString()).toBe('2026-12-01T00:15:00.000Z');
    expect(mapReserve({ data: { ttl: 10 } }, now).holdExpiresAt?.toISOString()).toBe('2026-12-01T00:10:00.000Z');
    expect(mapReserve({ data: {} }, now).holdExpiresAt).toBeNull();
  });

  it('normalises times', () => {
    expect(toHHmm('1:05 PM')).toBe('13:05');
    expect(toHHmm('12:00 am')).toBe('00:00');
    expect(toHHmm('0715')).toBe('07:15');
    expect(toHHmm('2026-12-20 18:40:00')).toBe('18:40');
    expect(toHHmm('soon')).toBeNull();
  });
});
