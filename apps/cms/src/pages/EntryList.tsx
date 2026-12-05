import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, ImageOff, Plus, Star } from 'lucide-react';
import { ARTICLE_FORMAT_LABELS, CAMPAIGN_AUDIENCE_LABELS, CMS_TYPE_LABELS, CMS_TYPES, PROMOTION_PLACEMENT_LABELS, articleFormat, couponOfferText, type CmsType } from '@yatrahyve/shared';
import { slugPrefix } from '../components/TypeForms';
import { ApiError, ago, dt, get, post, type Entry } from '../api';
import { useCms } from '../context';
import { useMedia } from '../components/MediaPicker';
import { Btn, DataTable, ErrorNote, LiveBadge, Loading, PageHeader, Panel, SearchBox, StatusBadge, Tabs, Tag, type Column } from '../components/ui';

const DESCRIPTIONS: Partial<Record<CmsType, string>> = {
  banner: 'Image banners in the homepage carousel. Use display dates to run them for a season.',
  promotion: 'Promotions for the announcement bar, homepage and results page. A promotion that promises a discount advertises a live coupon.',
  campaign: 'Marketing emails to customers who agreed to them. Each one is approved by someone else; publishing sends it, once. Unpublishing stops what hasn’t gone yet.',
  coupon: 'Codes customers type at flight and bus checkout. Each coupon is approved by someone else before it goes live, within the limits Operations sets.',
  destination: 'Destinations: cards on the homepage and /destinations, each with its own page, gallery and travel guides.',
  route: 'Route shortcuts on the homepage. Airports must be in the airline network; fares always come live from the airline.',
  article: 'Travel guides and articles at /inspiration, and blog posts at /blog.',
  feature: 'The “Why choose YatraHyve” reasons on the homepage.',
  page: 'Static pages such as About, Contact, FAQs and policies.',
  faq: 'Questions and answers by category, on the FAQs page and (when marked) the Help centre.',
  tour: 'Photos and marketing copy for tour packages. Link each entry to a package by its code; dates, prices and the itinerary are managed in Operations.',
  hero: 'The big headline area at the top of the homepage. The first active, live hero is shown.',
};

const ORDERED: CmsType[] = ['banner', 'destination', 'route', 'feature', 'hero', 'promotion', 'faq'];

type Tab = 'all' | 'live' | 'draft' | 'review' | 'scheduled' | 'archived';
const match = (e: Entry, t: Tab) =>
  t === 'all' ? e.status !== 'ARCHIVED' : t === 'live' ? e.liveState === 'live' : t === 'draft' ? e.status === 'DRAFT' : t === 'review' ? e.status === 'IN_REVIEW' || e.status === 'APPROVED' : t === 'scheduled' ? e.status === 'SCHEDULED' || e.liveState === 'upcoming' : e.status === 'ARCHIVED';

function Thumb({ id }: { id?: string | null }) {
  const m = useMedia(id);
  return m ? <img src={m.url} srcSet={m.srcset} sizes="64px" alt="" className="h-10 w-14 rounded-md object-cover" /> : <span className="flex h-10 w-14 items-center justify-center rounded-md bg-mist text-ink-faint"><ImageOff className="h-4 w-4" /></span>;
}
const imageOf = (e: Entry) => e.data.imageId ?? e.data.desktopImageId ?? e.data.backgroundImageId ?? null;

export function EntryListPage({ fixedType }: { fixedType?: CmsType }) {
  const params = useParams();
  const type = (fixedType ?? params.type) as CmsType;
  const navigate = useNavigate();
  const { canType, toast } = useCms();
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('all');
  const [q, setQ] = useState('');
  const load = useCallback(() => {
    setErr(null);
    get<{ entries: Entry[] }>(`/entries?type=${type}`)
      .then((r) => setRows(r.entries))
      .catch((e) => setErr(e.message));
  }, [type]);
  useEffect(() => {
    setRows(null);
    setTab('all');
    load();
  }, [load]);

  const filtered = useMemo(() => (rows ?? []).filter((e) => match(e, tab) && (!q || `${e.title} ${e.slug ?? ''}`.toLowerCase().includes(q.toLowerCase()))), [rows, tab, q]);
  if (!(CMS_TYPES as readonly string[]).includes(type)) return <ErrorNote msg="Unknown content type" />;
  const label = CMS_TYPE_LABELS[type];
  const orderable = ORDERED.includes(type) && tab === 'all' && !q;

  const move = async (i: number, d: number) => {
    const list = [...filtered];
    const [x] = list.splice(i, 1);
    list.splice(i + d, 0, x);
    setRows((r) => [...list, ...(r ?? []).filter((e) => !list.includes(e))]);
    try {
      await post('/entries/reorder', { type, ids: list.map((e) => e.id) });
      toast('Order saved — the site updates right away');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Could not reorder', 'error');
      load();
    }
  };

  const extra: Column<Entry>[] = [];
  if (type === 'route') extra.push({ key: 'route', label: 'Route', render: (e) => <span className="font-mono text-xs font-bold">{e.data.product === 'BUS' ? 'Bus · ' : 'Flight · '}{e.data.origin} → {e.data.destination}</span> });
  if (type === 'destination')
    extra.push({ key: 'code', label: 'Airport', render: (e) => (<span className="flex items-center gap-1.5">{e.data.airportCode ? <Tag tone="brand">{e.data.airportCode}</Tag> : '—'}{e.data.featured && <Star className="h-3.5 w-3.5 fill-marigold-400 text-marigold-500" aria-label="Featured" />}</span>) });
  if (type === 'article') extra.push({ key: 'format', label: 'Format', render: (e) => ARTICLE_FORMAT_LABELS[articleFormat(e.data)].one, sort: (e) => articleFormat(e.data) });
  if (type === 'article') extra.push({ key: 'cat', label: 'Category', render: (e) => e.data.category, sort: (e) => e.data.category });
  if (type === 'faq') extra.push({ key: 'cat', label: 'Category', render: (e) => e.data.category, sort: (e) => e.data.category });
  if (type === 'faq') extra.push({ key: 'help', label: 'Help centre', render: (e) => (e.data.showInHelp ? 'Yes' : '—') });
  if (type === 'route') extra.push({ key: 'rec', label: 'Recommended', render: (e) => (e.data.recommended ? e.data.badge || 'Yes' : '—') });
  if (type === 'page' || type === 'article' || type === 'destination') extra.push({ key: 'slug', label: 'URL', render: (e) => <span className="font-mono text-xs text-ink-soft">{slugPrefix(type, e.data)}{e.slug}</span> });
  if (type === 'coupon') {
    extra.push({ key: 'code', label: 'Code', render: (e) => <code className="font-mono text-xs font-bold">{e.data.code}</code>, sort: (e) => e.data.code });
    extra.push({ key: 'offer', label: 'Offer', render: (e) => <span className="text-xs">{couponOfferText(e.data as never)}</span> });
    extra.push({ key: 'valid', label: 'Valid', render: (e) => <span className="text-xs text-ink-soft">{e.data.validFrom || e.data.validTo ? `${e.data.validFrom ? dt(e.data.validFrom) : 'Now'} → ${e.data.validTo ? dt(e.data.validTo) : 'No end'}` : 'Always'}</span> });
  }
  if (type === 'campaign') {
    extra.push({ key: 'subject', label: 'Subject', render: (e) => <span className="text-xs">{e.data.subject}</span>, sort: (e) => e.data.subject });
    extra.push({ key: 'aud', label: 'Audience', render: (e) => <span className="text-xs text-ink-soft">{CAMPAIGN_AUDIENCE_LABELS[e.data.audience as keyof typeof CAMPAIGN_AUDIENCE_LABELS] ?? '—'}</span> });
  }
  if (type === 'promotion') extra.push({ key: 'coupon', label: 'Coupon', render: (e) => (e.data.couponCode ? <code className="font-mono text-xs font-bold">{e.data.couponCode}</code> : <span className="text-xs text-ink-faint">—</span>) });
  if (type === 'promotion') extra.push({ key: 'place', label: 'Placement', render: (e) => <span className="text-xs">{PROMOTION_PLACEMENT_LABELS[e.data.placement as keyof typeof PROMOTION_PLACEMENT_LABELS]}</span> });
  if (type === 'banner' || type === 'promotion' || type === 'hero')
    extra.push({ key: 'window', label: 'Display window', render: (e) => <span className="text-xs text-ink-soft">{e.startsAt || e.endsAt ? `${e.startsAt ? dt(e.startsAt) : 'Now'} → ${e.endsAt ? dt(e.endsAt) : 'No end'}` : 'Always'}</span> });

  const columns: Column<Entry>[] = [
    ...(orderable
      ? [
          {
            key: 'order',
            label: '',
            hideOnCard: true,
            render: (e: Entry) => {
              const i = filtered.indexOf(e);
              return (
                <span className="flex flex-col" onClick={(ev) => ev.stopPropagation()}>
                  <button disabled={i === 0 || !e.canEdit} onClick={() => move(i, -1)} className="rounded p-0.5 text-ink-faint hover:bg-mist hover:text-ink disabled:opacity-25" aria-label={`Move ${e.title} up`}><ArrowUp className="h-3.5 w-3.5" /></button>
                  <button disabled={i === filtered.length - 1 || !e.canEdit} onClick={() => move(i, 1)} className="rounded p-0.5 text-ink-faint hover:bg-mist hover:text-ink disabled:opacity-25" aria-label={`Move ${e.title} down`}><ArrowDown className="h-3.5 w-3.5" /></button>
                </span>
              );
            },
          } satisfies Column<Entry>,
        ]
      : []),
    ...(['banner', 'destination', 'route', 'article', 'promotion', 'hero'].includes(type) ? [{ key: 'img', label: '', hideOnCard: true, render: (e: Entry) => <Thumb id={imageOf(e)} /> }] : []),
    { key: 'title', label: 'Title', render: (e) => <span className="font-semibold text-ink">{e.title}</span>, sort: (e) => e.title.toLowerCase() },
    ...extra,
    { key: 'status', label: 'Status', render: (e) => <StatusBadge status={e.status} />, sort: (e) => e.status },
    { key: 'live', label: 'On site', render: (e) => <LiveBadge state={e.liveState} changes={e.hasUnpublishedChanges} /> },
    { key: 'updated', label: 'Updated', render: (e) => <span className="text-xs text-ink-soft" title={dt(e.updatedAt)}>{ago(e.updatedAt)}{e.updatedByName ? ` · ${e.updatedByName}` : ''}</span>, sort: (e) => e.updatedAt },
  ];

  const count = (t: Tab) => (rows ?? []).filter((e) => match(e, t)).length;

  return (
    <div>
      <PageHeader
        title={label.many}
        subtitle={DESCRIPTIONS[type]}
        actions={
          canType(type) && (
            <Link to={`/content/${type}/new`}>
              <Btn>
                <Plus className="h-4 w-4" /> New {label.one.toLowerCase()}
              </Btn>
            </Link>
          )
        }
      />
      <ErrorNote msg={err} />
      <Panel flush>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-2">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'all', label: 'All', count: count('all') },
              { value: 'live', label: 'Live', count: count('live') },
              { value: 'draft', label: 'Drafts', count: count('draft') },
              { value: 'review', label: 'In review', count: count('review') },
              { value: 'scheduled', label: 'Scheduled', count: count('scheduled') },
              { value: 'archived', label: 'Archived', count: count('archived') },
            ]}
          />
          <div className="pb-2">
            <SearchBox value={q} onChange={setQ} placeholder={`Search ${label.many.toLowerCase()}`} />
          </div>
        </div>
        {!rows ? (
          <Loading />
        ) : (
          <DataTable
            rows={filtered}
            rowKey={(e) => e.id}
            columns={columns}
            onRowClick={(e) => navigate(`/content/${type}/${e.id}`)}
            cardTitle={(e) => e.title}
            empty={
              <div className="py-12 text-center text-sm text-ink-faint">
                Nothing here yet.{' '}
                {canType(type) && (
                  <Link to={`/content/${type}/new`} className="font-semibold text-brand-700">
                    Create the first one
                  </Link>
                )}
              </div>
            }
          />
        )}
        {orderable && rows && rows.length > 1 && <p className="border-t border-line px-4 py-2.5 text-xs text-ink-faint">Use the arrows to change the order on the site. Order changes apply immediately.</p>}
      </Panel>
    </div>
  );
}

/** /pages/:slug → the editor for that standard page. */
export function PageBySlug() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    get<{ entries: Entry[] }>(`/entries?type=page`)
      .then((r) => {
        const p = r.entries.find((e) => e.slug === slug || e.publishedSlug === slug);
        if (p) navigate(`/content/page/${p.id}`, { replace: true });
        else setMsg(`There’s no page at /${slug} yet. Create it from All pages with that URL.`);
      })
      .catch((e) => setMsg(e.message));
  }, [slug, navigate]);
  return msg ? <ErrorNote msg={msg} /> : <Loading />;
}
