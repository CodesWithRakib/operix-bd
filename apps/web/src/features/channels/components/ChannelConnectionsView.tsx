'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLocale } from 'next-intl';
import type {
  ChannelConnectErrorCode,
  ChannelConnectionDto,
  ChannelProvider,
} from '@operix/contracts';
import {
  AlertTriangle,
  ArrowLeft,
  AtSign,
  CheckCircle2,
  ExternalLink,
  Globe,
  MessageCircle,
  MessagesSquare,
  Plug,
  RefreshCw,
  ShieldCheck,
  Unplug,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Input,
  Label,
  PageHeader,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StateBoundary,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  ToggleGroup,
  ToggleGroupItem,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import { ChannelBadge } from '../../inbox/components/ChannelIcon';
import {
  useConnectChannelMutation,
  useDisconnectChannelMutation,
  useGetChannelsQuery,
} from '../api/channels.api';
import { MetaAccountPickerSheet } from './MetaAccountPickerSheet';
import { WebsiteChatCustomizerCard } from './WebsiteChatCustomizerCard';

const CONNECT_ERROR_MESSAGES: Record<ChannelConnectErrorCode, { en: string; bn: string }> = {
  denied: {
    en: 'Meta authorization was cancelled. No account was connected.',
    bn: 'Meta অনুমোদন বাতিল হয়েছে। কোনো অ্যাকাউন্ট সংযুক্ত হয়নি।',
  },
  no_account: {
    en: 'No eligible account found. Grant access to a Facebook Page (for Instagram, link a professional account to it).',
    bn: 'কোনো উপযুক্ত অ্যাকাউন্ট পাওয়া যায়নি। Facebook পেজের অনুমতি দিন (ইনস্টাগ্রামের জন্য পেজের সাথে প্রফেশনাল অ্যাকাউন্ট লিংক করুন)।',
  },
  provider_error: {
    en: 'Meta rejected the request. Please try again.',
    bn: 'Meta অনুরোধটি প্রত্যাখ্যান করেছে। আবার চেষ্টা করুন।',
  },
  whatsapp_unsupported: {
    en: 'WhatsApp cannot be connected through this login flow yet.',
    bn: 'এই লগইন ফ্লো দিয়ে এখনো WhatsApp সংযুক্ত করা যায় না।',
  },
};

function isConnectErrorCode(value: string | null): value is ChannelConnectErrorCode {
  return value !== null && Object.hasOwn(CONNECT_ERROR_MESSAGES, value);
}

interface ChannelConnectionsViewProps {
  tenantId?: string;
  backHref?: string;
}

const PROVIDER_CARDS: Array<{
  provider: ChannelProvider;
  channel: 'MESSENGER' | 'INSTAGRAM' | 'WHATSAPP';
  labelEn: string;
  labelBn: string;
  Icon: typeof MessageCircle;
  accentClass: string;
}> = [
  {
    provider: 'META_MESSENGER',
    channel: 'MESSENGER',
    labelEn: 'Facebook Messenger',
    labelBn: 'ফেসবুক মেসেঞ্জার',
    Icon: MessageCircle,
    accentClass: 'text-sky-600',
  },
  {
    provider: 'META_INSTAGRAM',
    channel: 'INSTAGRAM',
    labelEn: 'Instagram Business',
    labelBn: 'ইনস্টাগ্রাম বিজনেস',
    Icon: AtSign,
    accentClass: 'text-pink-600',
  },
  {
    provider: 'WHATSAPP_CLOUD',
    channel: 'WHATSAPP',
    labelEn: 'WhatsApp Cloud API',
    labelBn: 'হোয়াটসঅ্যাপ ক্লাউড API',
    Icon: MessagesSquare,
    accentClass: 'text-emerald-600',
  },
];

export function ChannelConnectionsView({ tenantId, backHref }: ChannelConnectionsViewProps) {
  const locale = useLocale() === 'bn' ? 'bn' : 'en';
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const effectiveTenantId = tenantId ?? activeTenantId ?? me?.tenants[0]?.id ?? '';

  const channelsQuery = useGetChannelsQuery(
    effectiveTenantId ? { tenantId: effectiveTenantId } : undefined,
    { skip: !effectiveTenantId },
  );

  const [connectChannel, { isLoading: isConnecting }] = useConnectChannelMutation();
  const [disconnectChannel, { isLoading: isDisconnecting }] = useDisconnectChannelMutation();

  const [connectProvider, setConnectProvider] = useState<ChannelProvider | null>(null);
  const [connectMode, setConnectMode] = useState<'sandbox' | 'oauth'>('sandbox');
  const [externalAccountId, setExternalAccountId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [displayPhone, setDisplayPhone] = useState('');
  const [disconnectTarget, setDisconnectTarget] = useState<ChannelConnectionDto | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const permSet = useMemo(
    () => new Set(me?.permissions.map((p) => p.key) ?? []),
    [me?.permissions],
  );
  const canManage = permSet.has('channels.manage');
  const parsedErr = parseRtkError(channelsQuery.error);
  const overview = channelsQuery.data?.data;
  const connections = overview?.connections ?? [];
  const guidance = overview?.guidance ?? [];
  const connectedNotice = searchParams.get('connected');
  const selectionId = searchParams.get('metaSelection');
  const selectionTenantId = searchParams.get('metaTenant') ?? effectiveTenantId;
  const connectErrorCode = searchParams.get('connectError');
  const connectError = isConnectErrorCode(connectErrorCode)
    ? CONNECT_ERROR_MESSAGES[connectErrorCode][locale]
    : null;
  const errorBanner = actionError ?? connectError;
  // Facebook and Instagram require Meta login once a live app exists; manual IDs are sandbox only.
  const oauthOnly = Boolean(overview?.metaAppConfigured) && connectProvider !== 'WHATSAPP_CLOUD';

  const clearOAuthParams = () => router.replace(pathname);

  const openConnectModal = (provider: ChannelProvider, prefill?: ChannelConnectionDto) => {
    setActionError(null);
    setActionSuccess(null);
    setConnectProvider(provider);
    // `oauthOnly` providers hide the mode toggle, so the default must already be OAuth.
    setConnectMode(overview?.metaAppConfigured ? 'oauth' : 'sandbox');
    setExternalAccountId(prefill?.externalAccountId ?? '');
    setDisplayName(prefill?.displayName ?? '');
    setWabaId(
      typeof prefill?.metadata?.wabaId === 'string' ? prefill.metadata.wabaId : '',
    );
    setPhoneNumberId(
      typeof prefill?.metadata?.phoneNumberId === 'string'
        ? prefill.metadata.phoneNumberId
        : prefill?.externalAccountId ?? '',
    );
    setDisplayPhone(
      typeof prefill?.metadata?.displayPhoneNumber === 'string'
        ? prefill.metadata.displayPhoneNumber
        : '',
    );
  };

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connectProvider || !effectiveTenantId) return;
    setActionError(null);
    setActionSuccess(null);

    const redirectUri =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}`
        : undefined;

    try {
      const body =
        connectMode === 'oauth'
          ? { redirectUri }
          : connectProvider === 'WHATSAPP_CLOUD'
            ? {
                displayName: displayName.trim() || undefined,
                wabaPayload: {
                  wabaId: wabaId.trim() || `waba_dev_${Date.now()}`,
                  phoneNumberId: phoneNumberId.trim() || `wa_num_${Date.now()}`,
                  displayPhoneNumber: displayPhone.trim() || '+8801700001199',
                },
              }
            : {
                externalAccountId:
                  externalAccountId.trim() || `${connectProvider.toLowerCase()}_${Date.now()}`,
                displayName: displayName.trim() || undefined,
              };

      const res = await connectChannel({
        provider: connectProvider,
        body,
        idempotencyKey: crypto.randomUUID(),
        tenantId: effectiveTenantId,
      }).unwrap();

      if (res.data.mode === 'OAUTH_REDIRECT' && res.data.authUrl) {
        if (typeof window !== 'undefined') {
          window.location.assign(res.data.authUrl);
        }
        return;
      }

      setConnectProvider(null);
      setActionSuccess(
        locale === 'bn'
          ? `${res.data.connection?.displayName ?? connectProvider} সফলভাবে সংযুক্ত হয়েছে।`
          : `${res.data.connection?.displayName ?? connectProvider} connected.`,
      );
    } catch (err) {
      setActionError(parseRtkError(err)?.message ?? 'Unable to connect channel.');
    }
  };

  const handleConfirmDisconnect = async (reason: string) => {
    if (!disconnectTarget || !effectiveTenantId) return;
    setActionError(null);
    setActionSuccess(null);
    try {
      await disconnectChannel({
        connectionId: disconnectTarget.id,
        body: { reason: reason || 'Disconnected by administrator' },
        tenantId: effectiveTenantId,
      }).unwrap();
      setDisconnectTarget(null);
      setActionSuccess(
        locale === 'bn'
          ? 'চ্যানেল সংযোগ বিচ্ছিন্ন এবং টোকেন মুছে ফেলা হয়েছে।'
          : 'Channel disconnected and encrypted credentials destroyed.',
      );
    } catch (err) {
      setActionError(parseRtkError(err)?.message ?? 'Failed to disconnect channel.');
    }
  };

  const title = locale === 'bn' ? 'মেসেজিং চ্যানেল ও ইন্টিগ্রেশন' : 'Messaging Channels & Integrations';
  const description =
    locale === 'bn'
      ? `Meta Graph API ${overview?.graphApiVersion ?? 'v26.0'} · টোকেন এনক্রিপ্টেড ভল্টে সুরক্ষিত`
      : `Meta Graph API ${overview?.graphApiVersion ?? 'v26.0'} · Tokens encrypted in AES-256-GCM vault`;

  return (
    <div className="space-y-4">
      <PageHeader
        title={title}
        description={description}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {backHref ? (
              <Button variant="outline" size="sm" asChild>
                <Link href={backHref}>
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{locale === 'bn' ? 'পিছনে' : 'Back'}</span>
                </Link>
              </Button>
            ) : null}
            {overview ? (
              <Badge tone={overview.metaAppConfigured ? 'success' : 'warning'}>
                <ShieldCheck className="mr-1 h-3 w-3" aria-hidden="true" />
                {overview.metaAppConfigured
                  ? locale === 'bn'
                    ? 'লাইভ Meta App সক্রিয়'
                    : 'Live Meta App Configured'
                  : locale === 'bn'
                    ? 'ডেভ স্যান্ডবক্স মোড'
                    : 'Dev Sandbox Mode'}
              </Badge>
            ) : null}
          </div>
        }
      />

      {connectedNotice ? (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <span>
            {locale === 'bn'
              ? `চ্যানেল (${connectedNotice}) OAuth প্রক্রিয়ায় সফলভাবে সংযুক্ত হয়েছে।`
              : `Channel (${connectedNotice}) connected via verified OAuth callback.`}
          </span>
        </div>
      ) : null}

      {actionSuccess ? (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <span>{actionSuccess}</span>
        </div>
      ) : null}

      {errorBanner ? (
        <div className="flex items-center gap-2 rounded-xl bg-rose-50/80 px-3.5 py-2.5 text-xs text-rose-900">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
          <span>{errorBanner}</span>
        </div>
      ) : null}

      <StateBoundary
        isLoading={channelsQuery.isLoading || !effectiveTenantId}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        onRetry={() => void channelsQuery.refetch()}
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {PROVIDER_CARDS.map((card) => {
            const matched = connections.filter((c) => c.channel === card.channel);
            const activeCount = matched.filter((c) => c.status === 'ACTIVE').length;
            const expiredCount = matched.filter((c) => c.status === 'EXPIRED').length;
            const guide = guidance.find((g) => g.provider === card.provider);
            const steps = locale === 'bn' ? guide?.actionableStepsBn : guide?.actionableStepsEn;
            const Icon = card.Icon;

            return (
              <Card key={card.provider}>
                <CardHeader className="pb-2">
                  <div className="flex items-center gap-2">
                    <Icon className={`h-4 w-4 ${card.accentClass}`} aria-hidden="true" />
                    <CardTitle>{locale === 'bn' ? card.labelBn : card.labelEn}</CardTitle>
                  </div>
                  <Badge tone={expiredCount > 0 ? 'danger' : activeCount > 0 ? 'success' : 'neutral'}>
                    {expiredCount > 0
                      ? locale === 'bn'
                        ? `${expiredCount} মেয়াদোত্তীর্ণ`
                        : `${expiredCount} Expired`
                      : activeCount > 0
                        ? locale === 'bn'
                          ? `${activeCount} সক্রিয়`
                          : `${activeCount} Active`
                        : locale === 'bn'
                          ? 'সংযুক্ত নয়'
                          : 'Not connected'}
                  </Badge>
                </CardHeader>
                <CardContent className="space-y-2.5 text-xs">
                  {steps && steps.length > 0 ? (
                    <ul className="space-y-1 text-[11px] text-muted-foreground">
                      {steps.map((step, i) => (
                        <li key={i} className="leading-snug">
                          • {step}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {canManage ? (
                    <Button
                      size="sm"
                      variant={expiredCount > 0 ? 'default' : 'outline'}
                      className="w-full"
                      onClick={() => openConnectModal(card.provider)}
                    >
                      <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {expiredCount > 0
                          ? locale === 'bn'
                            ? 'পুনরায় সংযুক্ত করুন'
                            : 'Reconnect Account'
                          : locale === 'bn'
                            ? 'অ্যাকাউন্ট সংযুক্ত করুন'
                            : 'Connect Account'}
                      </span>
                    </Button>
                  ) : null}
                </CardContent>
              </Card>
            );
          })}

          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-slate-600" aria-hidden="true" />
                <CardTitle>{locale === 'bn' ? 'ওয়েবসাইট লাইভ চ্যাট' : 'Website Live Chat'}</CardTitle>
              </div>
              <Badge tone="success">{locale === 'bn' ? 'সক্রিয়' : 'Live Widget'}</Badge>
            </CardHeader>
            <CardContent className="space-y-2.5 text-[11px] text-muted-foreground">
              <p>
                {locale === 'bn'
                  ? 'এম্বেডেড শ্যাডো-ডম চ্যাট উইজেট সক্রিয় — নিচে ডোমেইন ও রঙ কাস্টমাইজ করুন।'
                  : 'Shadow-DOM chat widget ready — configure allowed origins, color & snippet below.'}
              </p>
              <Button size="sm" variant="outline" className="w-full" asChild>
                <a href="#website-chat-customizer">
                  {locale === 'bn' ? 'উইজেট সেটআপ দেখুন' : 'Configure Widget'}
                </a>
              </Button>
            </CardContent>
          </Card>
        </div>

        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle>
              {locale === 'bn'
                ? `সংযুক্ত চ্যানেল অ্যাকাউন্ট (${connections.length})`
                : `Connected Channel Accounts (${connections.length})`}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {connections.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                {locale === 'bn'
                  ? 'এখনো কোনো সোশ্যাল বা হোয়াটসঅ্যাপ অ্যাকাউন্ট সংযুক্ত হয়নি।'
                  : 'No messaging accounts connected for this tenant yet.'}
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{locale === 'bn' ? 'চ্যানেল' : 'Channel'}</TableHead>
                    <TableHead>{locale === 'bn' ? 'অ্যাকাউন্ট নাম' : 'Display Name'}</TableHead>
                    <TableHead>{locale === 'bn' ? 'এক্সটার্নাল আইডি' : 'External Account ID'}</TableHead>
                    <TableHead>{locale === 'bn' ? 'অবস্থা' : 'Status'}</TableHead>
                    <TableHead>{locale === 'bn' ? 'টোকেন ও রিভিউ' : 'Vault / Review'}</TableHead>
                    <TableHead>{locale === 'bn' ? 'সর্বশেষ সিঙ্ক' : 'Last Synced'}</TableHead>
                    {canManage ? (
                      <TableHead className="text-right">
                        {locale === 'bn' ? 'অ্যাকশন' : 'Actions'}
                      </TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {connections.map((conn) => {
                    const provider: ChannelProvider =
                      conn.provider === 'META_INSTAGRAM'
                        ? 'META_INSTAGRAM'
                        : conn.provider === 'WHATSAPP_CLOUD'
                          ? 'WHATSAPP_CLOUD'
                          : 'META_MESSENGER';
                    return (
                      <TableRow key={conn.id}>
                        <TableCell>
                          <ChannelBadge channel={conn.channel} />
                        </TableCell>
                        <TableCell>
                          <div className="font-medium text-foreground">{conn.displayName}</div>
                          {conn.lastError ? (
                            <div className="mt-0.5 max-w-xs truncate text-[11px] text-rose-600">
                              {conn.lastError}
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell className="font-mono text-[11px] text-muted-foreground">
                          {conn.externalAccountId}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={conn.status} />
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge tone={conn.hasStoredCredentials ? 'success' : 'neutral'}>
                              {conn.hasStoredCredentials ? 'AES Vault' : 'Loopback'}
                            </Badge>
                            {conn.appReviewPending ? (
                              <Badge tone="warning">Dev Sandbox</Badge>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="text-[11px] text-muted-foreground tabular-nums">
                          {conn.lastSyncedAt ? formatDhakaDateTime(conn.lastSyncedAt) : '—'}
                        </TableCell>
                        {canManage ? (
                          <TableCell className="text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {conn.channel !== 'WEBSITE_CHAT' &&
                              (conn.status === 'EXPIRED' || conn.status === 'DISCONNECTED') ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => openConnectModal(provider, conn)}
                                >
                                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                                  <span>{locale === 'bn' ? 'পুনঃসংযোগ' : 'Reconnect'}</span>
                                </Button>
                              ) : null}
                              {conn.status !== 'DISCONNECTED' ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setDisconnectTarget(conn)}
                                >
                                  <Unplug className="h-3 w-3 text-rose-600" aria-hidden="true" />
                                  <span>{locale === 'bn' ? 'বিচ্ছিন্ন' : 'Disconnect'}</span>
                                </Button>
                              ) : null}
                            </div>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {effectiveTenantId ? (
          <WebsiteChatCustomizerCard
            tenantId={effectiveTenantId}
            canManage={canManage}
            locale={locale}
          />
        ) : null}
      </StateBoundary>

      <Sheet
        open={Boolean(connectProvider)}
        onOpenChange={(open) => {
          if (!open) setConnectProvider(null);
        }}
      >
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>
              {locale === 'bn'
                ? `চ্যানেল সংযুক্ত করুন (${connectProvider ?? ''})`
                : `Connect Channel (${connectProvider ?? ''})`}
            </SheetTitle>
            <SheetDescription>
              {overview?.metaAppConfigured
                ? 'Authorize via Meta OAuth Dialog or register account details.'
                : 'Meta App credentials are in Sandbox Mode — authorize via single-use state callback or register sandbox account ID directly.'}
            </SheetDescription>
          </SheetHeader>

          <form onSubmit={handleConnectSubmit} className="flex flex-1 flex-col">
            <SheetBody className="space-y-3">
              {oauthOnly ? null : (
                <ToggleGroup
                  type="single"
                  aria-label="Channel setup mode"
                  value={connectMode}
                  onValueChange={(v) => {
                    if (v) setConnectMode(v as 'sandbox' | 'oauth');
                  }}
                  className="grid w-full grid-cols-2"
                >
                  <ToggleGroupItem value="sandbox">
                    {locale === 'bn' ? 'ডাইরেক্ট / স্যান্ডবক্স আইডি' : 'Direct / Sandbox Setup'}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="oauth">
                    {locale === 'bn' ? 'OAuth রিডাইরেক্ট ফ্লো' : 'OAuth Redirect Flow'}
                  </ToggleGroupItem>
                </ToggleGroup>
              )}

              {connectMode === 'sandbox' ? (
                connectProvider === 'WHATSAPP_CLOUD' ? (
                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <Label htmlFor="wa-waba-id">WABA ID</Label>
                      <Input
                        id="wa-waba-id"
                        value={wabaId}
                        onChange={(e) => setWabaId(e.target.value)}
                        placeholder="waba_dhaka_1001"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wa-phone-id">Phone Number ID</Label>
                      <Input
                        id="wa-phone-id"
                        value={phoneNumberId}
                        onChange={(e) => setPhoneNumberId(e.target.value)}
                        placeholder="104558899221"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wa-display-phone">Display Phone (+880)</Label>
                      <Input
                        id="wa-display-phone"
                        value={displayPhone}
                        onChange={(e) => setDisplayPhone(e.target.value)}
                        placeholder="+8801711002233"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <Label htmlFor="ch-ext-id">
                        {connectProvider === 'META_INSTAGRAM' ? 'Instagram Business ID' : 'Facebook Page ID'}
                      </Label>
                      <Input
                        id="ch-ext-id"
                        value={externalAccountId}
                        onChange={(e) => setExternalAccountId(e.target.value)}
                        placeholder={
                          connectProvider === 'META_INSTAGRAM'
                            ? 'ig_biz_shop_001'
                            : 'fb_page_shop_001'
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="ch-display-name">Display Name</Label>
                      <Input
                        id="ch-display-name"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Dhaka Loom Boutique"
                      />
                    </div>
                  </div>
                )
              ) : (
                <p className="rounded-xl bg-muted/45 p-3 text-xs text-muted-foreground">
                  Generates a single-use cryptographic Redis state nonce and redirects to{' '}
                  {overview?.metaAppConfigured
                    ? 'Facebook OAuth Dialog.'
                    : 'the local OAuth Sandbox callback endpoint.'}
                </p>
              )}
            </SheetBody>

            <SheetFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConnectProvider(null)}
              >
                {locale === 'bn' ? 'বাতিল' : 'Cancel'}
              </Button>
              <Button type="submit" size="sm" disabled={isConnecting}>
                {connectMode === 'oauth' ? (
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {isConnecting
                    ? locale === 'bn'
                      ? 'প্রক্রিয়াধীন...'
                      : 'Connecting...'
                    : connectMode === 'oauth'
                      ? locale === 'bn'
                        ? 'OAuth শুরু করুন'
                        : 'Continue OAuth'
                      : locale === 'bn'
                        ? 'সংযুক্ত করুন'
                        : 'Connect Channel'}
                </span>
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      {selectionId && selectionTenantId ? (
        <MetaAccountPickerSheet
          selectionId={selectionId}
          tenantId={selectionTenantId}
          locale={locale}
          onConnected={(connection) => {
            setActionSuccess(
              locale === 'bn'
                ? `${connection.displayName} সফলভাবে সংযুক্ত হয়েছে।`
                : `${connection.displayName} connected.`,
            );
            clearOAuthParams();
          }}
          onClose={clearOAuthParams}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(disconnectTarget)}
        onOpenChange={(open) => {
          if (!open) setDisconnectTarget(null);
        }}
        title={
          locale === 'bn'
            ? `চ্যানেল বিচ্ছিন্ন করুন (${disconnectTarget?.displayName ?? ''})`
            : `Disconnect Channel (${disconnectTarget?.displayName ?? ''})`
        }
        description={
          locale === 'bn'
            ? 'এতে এনক্রিপ্টেড অ্যাক্সেস টোকেন ভল্ট থেকে স্থায়ীভাবে মুছে যাবে।'
            : 'Disconnecting marks the channel DISCONNECTED, destroys the encrypted credential ciphertext, and blocks outbound sends until reconnected.'
        }
        variant="destructive"
        requireReason={true}
        reasonMinLength={3}
        isSubmitting={isDisconnecting}
        confirmLabel={locale === 'bn' ? 'বিচ্ছিন্ন করুন' : 'Disconnect'}
        onConfirm={handleConfirmDisconnect}
      />
    </div>
  );
}
