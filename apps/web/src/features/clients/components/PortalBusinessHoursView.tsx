'use client';

import { useState } from 'react';
import type { BusinessHourDto, HolidayDto } from '@operix/contracts';
import { Calendar, Clock, Plus, Trash2 } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Label,
  PageHeader,
  StateBoundary,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import {
  useGetClientDetailQuery,
  usePutBusinessHoursMutation,
} from '../api/clients.api';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function normalizeHhMm(val: string): string {
  return val.slice(0, 5);
}

export function PortalBusinessHoursView() {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const tenantId = useAppSelector((s) => s.ui.activeTenantId) ?? me?.tenants[0]?.id ?? '';
  const permSet = new Set((me?.permissions ?? []).map((p) => p.key));
  const canUpdate = permSet.has('clients.update');

  const detailQuery = useGetClientDetailQuery(tenantId, { skip: !tenantId });
  const [putHours, { isLoading: isSaving }] = usePutBusinessHoursMutation();

  const detail = detailQuery.data?.data;
  const parsedErr = parseRtkError(detailQuery.error);

  const [draftHours, setDraftHours] = useState<BusinessHourDto[] | null>(null);
  const [draftHolidays, setDraftHolidays] = useState<HolidayDto[] | null>(null);
  const [newHolidayDate, setNewHolidayDate] = useState('');
  const [newHolidayName, setNewHolidayName] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);

  const hours = draftHours ?? detail?.businessHours ?? [];
  const holidays = draftHolidays ?? detail?.holidays ?? [];

  const updateDay = (dayOfWeek: number, patch: Partial<BusinessHourDto>) => {
    const base = draftHours ?? detail?.businessHours ?? [];
    setDraftHours(
      base.map((h) => (h.dayOfWeek === dayOfWeek ? { ...h, ...patch } : h)),
    );
  };

  const addHoliday = () => {
    if (!newHolidayDate.trim() || !newHolidayName.trim()) return;
    const base = draftHolidays ?? detail?.holidays ?? [];
    if (base.some((h) => h.holidayDate === newHolidayDate.trim())) {
      setSaveErr('A holiday already exists on that date.');
      return;
    }
    setSaveErr(null);
    setDraftHolidays([
      ...base,
      {
        id: `tmp-${newHolidayDate.trim()}`,
        holidayDate: newHolidayDate.trim(),
        name: newHolidayName.trim(),
      },
    ]);
    setNewHolidayDate('');
    setNewHolidayName('');
  };

  const removeHoliday = (holidayDate: string) => {
    const base = draftHolidays ?? detail?.holidays ?? [];
    setDraftHolidays(base.filter((h) => h.holidayDate !== holidayDate));
  };

  const handleSave = async () => {
    if (!tenantId || !canUpdate) return;
    setNotice(null);
    setSaveErr(null);
    try {
      await putHours({
        tenantId,
        body: {
          hours: hours.map((h) => ({
            dayOfWeek: h.dayOfWeek,
            isOpen: h.isOpen,
            openTime: normalizeHhMm(h.openTime),
            closeTime: normalizeHhMm(h.closeTime),
          })),
          holidays: holidays.map((h) => ({
            holidayDate: h.holidayDate,
            name: h.name,
          })),
        },
      }).unwrap();
      setNotice('Operating hours and Bangladesh holiday schedule saved.');
    } catch (err) {
      const parsed = parseRtkError(err);
      setSaveErr(parsed?.message ?? 'Failed updating operating hours.');
    }
  };

  return (
    <StateBoundary
      isLoading={detailQuery.isLoading}
      isForbidden={parsedErr?.status === 403}
      errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
      requestId={parsedErr?.requestId}
      onRetry={() => void detailQuery.refetch()}
      isEmpty={!detail}
    >
      {detail ? (
        <div className="space-y-4">
          <PageHeader
            title="Operating Hours & Holidays"
            description="Configure 7-day support and order-processing windows in Asia/Dhaka time (used by SLA clocks)."
            actions={
              canUpdate ? (
                <Button size="sm" disabled={isSaving} onClick={() => void handleSave()}>
                  {isSaving ? 'Saving...' : 'Save Schedule'}
                </Button>
              ) : null
            }
          />

          {notice ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
              {notice}
            </div>
          ) : null}
          {saveErr ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {saveErr}
            </div>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Weekly Operating Windows (Asia/Dhaka)</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {hours.map((h) => (
                <div
                  key={h.dayOfWeek}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/50 px-3 py-2"
                >
                  <div className="flex min-w-36 items-center gap-2.5">
                    <Checkbox
                      id={`day-open-${h.dayOfWeek}`}
                      checked={h.isOpen}
                      disabled={!canUpdate || isSaving}
                      onCheckedChange={(checked) =>
                        updateDay(h.dayOfWeek, { isOpen: Boolean(checked) })
                      }
                    />
                    <Label htmlFor={`day-open-${h.dayOfWeek}`} className="cursor-pointer font-medium">
                      {DAY_NAMES[h.dayOfWeek]}
                    </Label>
                  </div>

                  {h.isOpen ? (
                    <div className="flex items-center gap-2">
                      <Input
                        type="time"
                        className="h-8 w-32"
                        disabled={!canUpdate || isSaving}
                        value={normalizeHhMm(h.openTime)}
                        onChange={(e) => updateDay(h.dayOfWeek, { openTime: e.target.value })}
                      />
                      <span className="text-muted-foreground">to</span>
                      <Input
                        type="time"
                        className="h-8 w-32"
                        disabled={!canUpdate || isSaving}
                        value={normalizeHhMm(h.closeTime)}
                        onChange={(e) => updateDay(h.dayOfWeek, { closeTime: e.target.value })}
                      />
                    </div>
                  ) : (
                    <span className="font-mono text-[11px] text-muted-foreground">Closed</span>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Bangladesh Public & Eid Holidays</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              {holidays.length === 0 ? (
                <p className="text-muted-foreground">No custom holiday closures scheduled.</p>
              ) : (
                <div className="divide-y divide-border/50">
                  {holidays.map((hol) => (
                    <div
                      key={hol.holidayDate}
                      className="flex items-center justify-between gap-2 py-2"
                    >
                      <div>
                        <span className="font-mono font-semibold text-foreground">
                          {hol.holidayDate}
                        </span>
                        <span className="mx-2 text-muted-foreground">·</span>
                        <span>{hol.name}</span>
                      </div>
                      {canUpdate ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => removeHoliday(hol.holidayDate)}
                          aria-label={`Remove ${hol.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}

              {canUpdate ? (
                <div className="flex flex-wrap items-end gap-2 border-t border-border/50 pt-3">
                  <div className="space-y-1">
                    <Label htmlFor="hol-date" className="text-[11px]">
                      Date
                    </Label>
                    <Input
                      id="hol-date"
                      type="date"
                      className="h-8 w-40"
                      value={newHolidayDate}
                      onChange={(e) => setNewHolidayDate(e.target.value)}
                    />
                  </div>
                  <div className="min-w-48 flex-1 space-y-1">
                    <Label htmlFor="hol-name" className="text-[11px]">
                      Holiday Name
                    </Label>
                    <Input
                      id="hol-name"
                      className="h-8"
                      placeholder="e.g. Eid-ul-Fitr Holiday"
                      value={newHolidayName}
                      onChange={(e) => setNewHolidayName(e.target.value)}
                    />
                  </div>
                  <Button type="button" size="sm" variant="outline" onClick={addHoliday}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add Holiday</span>
                  </Button>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
      ) : null}
    </StateBoundary>
  );
}
