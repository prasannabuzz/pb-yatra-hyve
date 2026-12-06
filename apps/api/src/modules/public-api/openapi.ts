import { rentalFeedSchema, tourFeedSchema } from '../distribution/feed.service';
import { z } from 'zod';
import { API_SCOPE_LABELS, MAX_ESIMS_PER_BOOKING, WEBHOOK_EVENTS, type ApiScope } from '@yatrahyve/shared';
import { BOOKING_BODIES } from '../../routes/b2b-bookings.routes';
import { flightSearchSchema } from '../../routes/public.routes';
import { busSearchSchema } from '../../routes/bus.routes';
import { esimSearchSchema } from '../../routes/esim.routes';
import { intlSearchSchema } from '../intl-flights/intl-flights.service';
import { hotelSearchSchema } from '../hotels/hotels.service';
import { tourListSchema, tourQuoteSchema } from '../tours/tours.service';
import { insurancePriceSchema, insuranceQuoteSchema } from '../insurance/insurance.service';
import { rentalSearchSchema } from '../rentals/rentals.service';

/**
 * The public API's OpenAPI 3.1 document (7.3), served at GET /api/v1/openapi.json. Request bodies and queries are
 * generated from the same Zod schemas the routes validate with, so the document can't drift from the code.
 * Answers are described in prose: they are the Business portal's own shapes.
 */

type Op = {
  method: 'get' | 'post';
  path: string;
  tag: string;
  summary: string;
  scope: ApiScope | null;
  body?: z.ZodType;
  query?: z.ZodType;
  idempotent?: boolean;
  pdf?: boolean;
};

const json = (s: z.ZodType) => z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
const ids = (...names: string[]) => names.map((n) => ({ name: n, in: 'path', required: true, schema: { type: 'string' } }));

const OPS: Op[] = [
  { method: 'get', path: '/catalog', tag: 'Catalogue', summary: 'The products this agency can sell now', scope: null },
  // flights in Nepal
  { method: 'get', path: '/airports', tag: 'Flights in Nepal', summary: 'Airports (optional ?q=)', scope: 'search' },
  { method: 'post', path: '/flights/search', tag: 'Flights in Nepal', summary: 'Search flights', scope: 'search', body: flightSearchSchema },
  { method: 'post', path: '/flights/quote', tag: 'Flights in Nepal', summary: 'The agency’s price for chosen offers', scope: 'search', body: z.object({ outboundOfferId: z.string().uuid(), inboundOfferId: z.string().uuid().nullish() }) },
  { method: 'post', path: '/flights/bookings', tag: 'Flights in Nepal', summary: 'Book and hold seats', scope: 'book', body: BOOKING_BODIES.flightBooking, idempotent: true },
  // international flights
  { method: 'get', path: '/intl-flights/places', tag: 'International flights', summary: 'Airports and cities', scope: 'search' },
  { method: 'post', path: '/intl-flights/search', tag: 'International flights', summary: 'Search flights', scope: 'search', body: intlSearchSchema },
  { method: 'post', path: '/intl-flights/offers/{id}/price', tag: 'International flights', summary: 'Check an offer’s price before booking', scope: 'search' },
  { method: 'post', path: '/intl-flights/bookings', tag: 'International flights', summary: 'Book', scope: 'book', body: BOOKING_BODIES.intlBooking, idempotent: true },
  // hotels
  { method: 'get', path: '/hotels/destinations', tag: 'Hotels', summary: 'Destinations', scope: 'search' },
  { method: 'post', path: '/hotels/search', tag: 'Hotels', summary: 'Search hotels', scope: 'search', body: hotelSearchSchema },
  { method: 'post', path: '/hotels/{hotelId}/rates', tag: 'Hotels', summary: 'A hotel’s rates', scope: 'search', body: hotelSearchSchema },
  { method: 'post', path: '/hotels/rates/{id}/check', tag: 'Hotels', summary: 'Check a rate before booking', scope: 'search' },
  { method: 'post', path: '/hotels/bookings', tag: 'Hotels', summary: 'Book', scope: 'book', body: BOOKING_BODIES.hotelBooking, idempotent: true },
  // buses
  { method: 'get', path: '/bus/cities', tag: 'Buses', summary: 'Cities', scope: 'search' },
  { method: 'get', path: '/bus/search', tag: 'Buses', summary: 'Search trips', scope: 'search', query: busSearchSchema },
  { method: 'get', path: '/bus/trips/{tripId}/seats', tag: 'Buses', summary: 'A trip’s seat map', scope: 'search' },
  { method: 'post', path: '/bus/quote', tag: 'Buses', summary: 'The agency’s price for chosen seats', scope: 'search', body: z.object({ tripId: z.string().uuid(), seatNumbers: z.array(z.string()).min(1).max(10) }) },
  { method: 'post', path: '/bus/bookings', tag: 'Buses', summary: 'Book seats', scope: 'book', body: BOOKING_BODIES.busBooking, idempotent: true },
  // rentals
  { method: 'get', path: '/rentals/places', tag: 'Car with driver', summary: 'Pickup places', scope: 'search' },
  { method: 'post', path: '/rentals/search', tag: 'Car with driver', summary: 'Search vehicles', scope: 'search', body: rentalSearchSchema },
  { method: 'get', path: '/rentals/offers/{id}', tag: 'Car with driver', summary: 'An offer', scope: 'search' },
  { method: 'post', path: '/rentals/offers/{id}/check', tag: 'Car with driver', summary: 'Check an offer before booking', scope: 'search' },
  { method: 'post', path: '/rentals/bookings', tag: 'Car with driver', summary: 'Book', scope: 'book', body: BOOKING_BODIES.rentalBooking, idempotent: true },
  // eSIM
  { method: 'get', path: '/esim/destinations', tag: 'Travel eSIM', summary: 'Countries and regions', scope: 'search' },
  { method: 'get', path: '/esim/packages', tag: 'Travel eSIM', summary: 'Packages for a destination', scope: 'search', query: esimSearchSchema },
  { method: 'get', path: '/esim/packages/{id}', tag: 'Travel eSIM', summary: 'A package', scope: 'search' },
  { method: 'post', path: '/esim/quote', tag: 'Travel eSIM', summary: 'The agency’s price', scope: 'search', body: z.object({ packageId: z.string().uuid(), quantity: z.number().int().min(1).max(MAX_ESIMS_PER_BOOKING) }) },
  { method: 'post', path: '/esim/bookings', tag: 'Travel eSIM', summary: 'Book', scope: 'book', body: BOOKING_BODIES.esimBooking, idempotent: true },
  // tours
  { method: 'get', path: '/tours', tag: 'Tours and activities', summary: 'Tours', scope: 'search', query: tourListSchema },
  { method: 'get', path: '/tours/{slug}', tag: 'Tours and activities', summary: 'A tour with its departures', scope: 'search' },
  { method: 'post', path: '/tours/quote', tag: 'Tours and activities', summary: 'A party’s price', scope: 'search', body: tourQuoteSchema },
  { method: 'post', path: '/tours/bookings', tag: 'Tours and activities', summary: 'Book', scope: 'book', body: BOOKING_BODIES.tourBooking, idempotent: true },
  // insurance
  { method: 'get', path: '/insurance/countries', tag: 'Travel insurance', summary: 'Countries', scope: 'search' },
  { method: 'post', path: '/insurance/quote', tag: 'Travel insurance', summary: 'Plans for a trip', scope: 'search', body: insuranceQuoteSchema },
  { method: 'get', path: '/insurance/offers/{id}', tag: 'Travel insurance', summary: 'A plan', scope: 'search' },
  { method: 'post', path: '/insurance/offers/{id}/price', tag: 'Travel insurance', summary: 'A plan’s price with options', scope: 'search', body: insurancePriceSchema },
  { method: 'get', path: '/insurance/trip/{ref}', tag: 'Travel insurance', summary: 'The trip to insure from one of the agency’s bookings', scope: 'book' },
  { method: 'post', path: '/insurance/bookings', tag: 'Travel insurance', summary: 'Buy a policy', scope: 'book', body: BOOKING_BODIES.insuranceBooking, idempotent: true },
  // bookings
  { method: 'get', path: '/distribution', tag: 'Distribution', summary: 'Your distribution agreement (net rates) and allotments', scope: 'search' },
  { method: 'get', path: '/distribution/tours', tag: 'Distribution', summary: 'Tours feed: content, departures at your net prices, places you can book and your allotments (?updatedSince=)', scope: 'search', query: tourFeedSchema },
  { method: 'get', path: '/distribution/rentals', tag: 'Distribution', summary: 'Rentals feed: partners, net rate cards and vehicles free per day (?from=&to=, at most 62 days)', scope: 'search', query: rentalFeedSchema },
  { method: 'get', path: '/bookings', tag: 'Bookings', summary: 'The agency’s bookings (filters: stage, product, q, from, to, page)', scope: 'read' },
  { method: 'get', path: '/bookings/{ref}', tag: 'Bookings', summary: 'Retrieve a booking', scope: 'read' },
  { method: 'post', path: '/bookings/{ref}/reserve', tag: 'Bookings', summary: 'Hold a flight again after a fare change or failed hold', scope: 'book', idempotent: true },
  { method: 'get', path: '/bookings/{ref}/payment-methods', tag: 'Bookings', summary: 'What can pay for it (the API pays from the wallet)', scope: 'read' },
  { method: 'post', path: '/bookings/{ref}/pay', tag: 'Bookings', summary: 'Pay from the wallet (balance plus credit)', scope: 'pay', body: z.object({ method: z.literal('wallet') }), idempotent: true },
  { method: 'get', path: '/bookings/{ref}/cancellation', tag: 'Bookings', summary: 'Cancellation quote under the supplier’s rules', scope: 'cancel' },
  { method: 'post', path: '/bookings/{ref}/cancel', tag: 'Bookings', summary: 'Cancel', scope: 'cancel', body: z.object({ reason: z.string().max(500).nullish() }), idempotent: true },
  { method: 'get', path: '/bookings/{ref}/eticket.pdf', tag: 'Documents', summary: 'E-ticket, voucher or policy (PDF)', scope: 'read', pdf: true },
  { method: 'get', path: '/bookings/{ref}/invoices/{id}/pdf', tag: 'Documents', summary: 'An invoice (PDF)', scope: 'read', pdf: true },
];

const ERROR = { $ref: '#/components/schemas/Error' };

let cached: Record<string, unknown> | null = null;

export function openApiDocument(serverUrl: string): Record<string, unknown> {
  if (cached && (cached.servers as { url: string }[])[0].url === serverUrl) return cached;
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of OPS) {
    const params = [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    const query = op.query ? json(op.query) : null;
    const queryParams = query
      ? Object.entries((query.properties ?? {}) as Record<string, unknown>).map(([name, schema]) => ({ name, in: 'query', required: ((query.required as string[]) ?? []).includes(name), schema }))
      : [];
    const parameters = [...ids(...params), ...queryParams, ...(op.idempotent ? [{ $ref: '#/components/parameters/IdempotencyKey' }] : [])];
    paths[op.path] ??= {};
    paths[op.path][op.method] = {
      tags: [op.tag],
      summary: op.summary,
      description: op.scope ? `Scope: \`${op.scope}\` (${API_SCOPE_LABELS[op.scope]}).` : 'Any scope.',
      ...(parameters.length ? { parameters } : {}),
      ...(op.body ? { requestBody: { required: true, content: { 'application/json': { schema: json(op.body) } } } } : {}),
      responses: {
        [op.path.endsWith('/bookings') && op.method === 'post' ? '201' : '200']: op.pdf
          ? { description: 'The document', content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } } }
          : { description: 'Success', content: { 'application/json': { schema: { type: 'object' } } } },
        '400': { description: 'Invalid request', content: { 'application/json': { schema: ERROR } } },
        '401': { description: 'Missing or invalid API key', content: { 'application/json': { schema: ERROR } } },
        '403': { description: 'Scope, permission, IP address, suspended client, or a sandbox key reaching a live supplier', content: { 'application/json': { schema: ERROR } } },
        '429': { description: 'Over the client’s rate limit (see the RateLimit-* headers)', content: { 'application/json': { schema: ERROR } } },
      },
    };
  }
  cached = {
    openapi: '3.1.0',
    info: {
      title: 'YatraHyve booking API',
      version: '1.0.0',
      description: [
        'Book flights in Nepal, international flights, hotels, buses, cars with a driver, travel eSIMs, tours and travel insurance for your agency’s customers, at your agency’s prices, paid from your agency’s wallet and credit.',
        '',
        '**Keys.** Create an API client in YatraHyve Business → Developers and send its key as `Authorization: Bearer <key>`. Live keys start `yh_live_`, sandbox keys `yh_test_`. A sandbox key only reaches test suppliers and only sees bookings made with sandbox keys.',
        '',
        '**Idempotency.** Booking, holding again, paying and cancelling need an `Idempotency-Key` header (8–80 letters, digits, `-` or `_`). A retry with the same key and request gets the first answer again (`Idempotent-Replayed: true`); the same key with a different request is refused (422).',
        '',
        `**Webhooks.** Events: ${WEBHOOK_EVENTS.map((e) => `\`${e}\``).join(', ')}, for the bookings your client made. Each is a POST with \`YatraHyve-Signature: t=<unix seconds>,v1=<hex>\`, where v1 is HMAC-SHA256 of \`<t>.<raw body>\` with the webhook's secret. Answer 2xx within 10 seconds; failures are retried with backoff for about two hours. Use the event \`id\` to ignore repeats.`,
        '',
        '**Money.** Every amount is in Nepali rupees (NPR).',
      ].join('\n'),
    },
    servers: [{ url: serverUrl }],
    security: [{ apiKey: [] }],
    components: {
      securitySchemes: { apiKey: { type: 'http', scheme: 'bearer', description: 'yh_live_… or yh_test_…' } },
      parameters: { IdempotencyKey: { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,80}$' } } },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: { error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' }, details: {} } } },
        },
      },
    },
    paths,
  };
  return cached;
}

/** For tests: every route the document describes, as "GET /path/{param}". */
export const documentedOperations = () => OPS.map((o) => `${o.method.toUpperCase()} ${o.path}`);
