'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, Globe, Plus, Save, X } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Switch,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import {
  useGetWidgetConfigQuery,
  useUpdateWidgetConfigMutation,
} from '../api/channels.api';

interface WebsiteChatCustomizerCardProps {
  tenantId: string;
  canManage: boolean;
  locale: 'en' | 'bn';
}

export function WebsiteChatCustomizerCard({
  tenantId,
  canManage,
  locale,
}: WebsiteChatCustomizerCardProps) {
  const widgetQuery = useGetWidgetConfigQuery({ tenantId }, { skip: !tenantId });
  const [updateWidgetConfig, { isLoading: isSaving }] = useUpdateWidgetConfigMutation();

  const cfg = widgetQuery.data?.data;

  const [isEnabled, setIsEnabled] = useState(true);
  const [brandColor, setBrandColor] = useState('#0F172A');
  const [welcomeEn, setWelcomeEn] = useState('');
  const [welcomeBn, setWelcomeBn] = useState('');
  const [allowedOrigins, setAllowedOrigins] = useState<string[]>([]);
  const [newOrigin, setNewOrigin] = useState('');
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!cfg) return;
    setIsEnabled(cfg.isEnabled);
    setBrandColor(cfg.brandColor);
    setWelcomeEn(cfg.welcomeMessageEn);
    setWelcomeBn(cfg.welcomeMessageBn);
    setAllowedOrigins(cfg.allowedOrigins);
  }, [cfg]);

  if (widgetQuery.isLoading || !cfg) {
    return null;
  }

  const handleAddOrigin = () => {
    const trimmed = newOrigin.trim();
    if (!trimmed) return;
    if (!allowedOrigins.includes(trimmed)) {
      setAllowedOrigins((prev) => [...prev, trimmed]);
    }
    setNewOrigin('');
  };

  const handleRemoveOrigin = (originToRemove: string) => {
    setAllowedOrigins((prev) => prev.filter((o) => o !== originToRemove));
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(cfg.embedScript);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored in non-clipboard environments
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      await updateWidgetConfig({
        tenantId,
        body: {
          allowedOrigins,
          brandColor,
          welcomeMessageBn: welcomeBn.trim(),
          welcomeMessageEn: welcomeEn.trim(),
          isEnabled,
        },
      }).unwrap();
      setStatusMsg(
        locale === 'bn'
          ? 'ওয়েবসাইট চ্যাট উইজেট সেটিংস সংরক্ষণ করা হয়েছে।'
          : 'Website live chat configuration saved.',
      );
    } catch (err) {
      setErrorMsg(parseRtkError(err)?.message ?? 'Unable to save widget configuration.');
    }
  };

  return (
    <Card id="website-chat-customizer">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Globe className="h-4 w-4 text-primary" aria-hidden="true" />
          <CardTitle>
            {locale === 'bn'
              ? 'ওয়েবসাইট লাইভ চ্যাট উইজেট কাস্টমাইজার'
              : 'Website Live Chat Widget & Embed Customizer'}
          </CardTitle>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={isEnabled ? 'success' : 'neutral'}>
            {isEnabled
              ? locale === 'bn'
                ? 'সক্রিয়'
                : 'Enabled'
              : locale === 'bn'
                ? 'বন্ধ'
                : 'Disabled'}
          </Badge>
          <Badge tone="neutral" className="font-mono text-[11px]">
            {cfg.widgetKey}
          </Badge>
        </div>
        <CardDescription>
          {locale === 'bn'
            ? 'Shadow-DOM স্ক্রিপ্ট আপনার ওয়েবসাইটে যোগ করুন এবং অনুমোদিত HTTPS ডোমেইন নিয়ন্ত্রণ করুন।'
            : 'Embed the isolated Shadow-DOM chat script on authorized storefront domains.'}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4 text-xs">
        <div className="space-y-2 rounded-xl bg-muted/45 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-foreground">
              {locale === 'bn' ? 'এম্বেড স্ক্রিপ্ট (Copy & Paste)' : 'Embed Script Snippet'}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={() => void handleCopySnippet()}>
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {copied
                  ? locale === 'bn'
                    ? 'কপি হয়েছে'
                    : 'Copied'
                  : locale === 'bn'
                    ? 'স্ক্রিপ্ট কপি'
                    : 'Copy Snippet'}
              </span>
            </Button>
          </div>
          <pre className="overflow-x-auto rounded-xl border border-border/35 bg-card px-3 py-2 font-mono text-[11px] text-foreground">
            {cfg.embedScript}
          </pre>
        </div>

        <form onSubmit={handleSave} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/45 px-3.5 py-2.5">
            <div>
              <p className="font-medium text-foreground">
                {locale === 'bn' ? 'লাইভ চ্যাট চালু/বন্ধ' : 'Widget Visibility'}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {locale === 'bn'
                  ? 'বন্ধ করলে স্টোরফ্রন্টে চ্যাট বাটন লুকানো থাকবে।'
                  : 'Controls whether the live chat launcher appears on seller storefronts.'}
              </p>
            </div>
            <Switch
              checked={isEnabled}
              disabled={!canManage || isSaving}
              onCheckedChange={setIsEnabled}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="widget-brand-color">
                {locale === 'bn' ? 'ব্র্যান্ড রঙ (#Hex)' : 'Brand Color (#Hex)'}
              </Label>
              <div className="flex items-center gap-2">
                <input
                  aria-label="Pick brand color"
                  type="color"
                  value={/^#[0-9A-Fa-f]{6}$/.test(brandColor) ? brandColor : '#0F172A'}
                  disabled={!canManage}
                  onChange={(e) => setBrandColor(e.target.value.toUpperCase())}
                  className="h-9 w-11 shrink-0 cursor-pointer rounded-xl border border-border/45 bg-card p-1"
                />
                <Input
                  id="widget-brand-color"
                  value={brandColor}
                  disabled={!canManage}
                  onChange={(e) => setBrandColor(e.target.value)}
                  placeholder="#0F172A"
                  className="font-mono"
                />
              </div>
            </div>

            <div className="space-y-1 md:col-span-2">
              <Label htmlFor="widget-origin-input">
                {locale === 'bn'
                  ? 'অনুমোদিত ডোমেইন অরিজিন (HTTPS বা *.domain)'
                  : 'Allowed Origins (HTTPS or https://*.domain)'}
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="widget-origin-input"
                  value={newOrigin}
                  disabled={!canManage}
                  onChange={(e) => setNewOrigin(e.target.value)}
                  placeholder="https://shop.example.com"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!canManage || !newOrigin.trim()}
                  onClick={handleAddOrigin}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{locale === 'bn' ? 'যোগ করুন' : 'Add Origin'}</span>
                </Button>
              </div>
              {allowedOrigins.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 pt-1.5">
                  {allowedOrigins.map((origin) => (
                    <Badge
                      key={origin}
                      tone="neutral"
                      className="gap-1.5 py-1 pr-1.5 font-mono text-[11px]"
                    >
                      <span>{origin}</span>
                      {canManage ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${origin}`}
                          onClick={() => handleRemoveOrigin(origin)}
                          className="h-4 w-4 rounded-full p-0 text-muted-foreground hover:bg-rose-100 hover:text-rose-600"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </Button>
                      ) : null}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="widget-welcome-en">Welcome Greeting (English)</Label>
              <Textarea
                id="widget-welcome-en"
                rows={2}
                disabled={!canManage}
                value={welcomeEn}
                onChange={(e) => setWelcomeEn(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="widget-welcome-bn">স্বাগতম বার্তা (বাংলা)</Label>
              <Textarea
                id="widget-welcome-bn"
                rows={2}
                disabled={!canManage}
                value={welcomeBn}
                onChange={(e) => setWelcomeBn(e.target.value)}
              />
            </div>
          </div>

          {statusMsg ? <p className="text-xs font-medium text-emerald-700">{statusMsg}</p> : null}
          {errorMsg ? <p className="text-xs font-medium text-rose-600">{errorMsg}</p> : null}

          {canManage ? (
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={isSaving}>
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {isSaving
                    ? locale === 'bn'
                      ? 'সংরক্ষণ হচ্ছে...'
                      : 'Saving...'
                    : locale === 'bn'
                      ? 'উইজেট সেটিংস সংরক্ষণ'
                      : 'Save Widget Settings'}
                </span>
              </Button>
            </div>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
