import { ChevronDown, ChevronRight, ClipboardList } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { JobRow } from '@/components/setup/JobRow';
import { RepeatSheet, TimeSheet } from '@/components/setup/JobSheets';
import { Button, ConfirmSheet, Notice, SegmentedControl, SettingsList, Sheet, showToast, SwitchRow, Text } from '@/components/ui';
import type { TurnsGoTo } from '@/engine/types';
import { newJobDraft, type JobDraft } from '@/lib/groupCreate';
import { checkJob, deleteJobCommands, jobEditCommands, newJobCommands, type JobView } from '@/lib/groupPage';
import { todayIn } from '@/lib/groupSetup';
import type { GroupDetails } from '@/lib/groups';
import { useTheme } from '@/theme';

import type { RunCommand } from './runCommand';

/**
 * Edit a job, or add one (prototype `SHEETS.job`): the same sentence row as setup,
 * `[Greeter] · [every Sunday ▾] · [10:00am]`. Saving refills the turns; deleting removes its
 * upcoming dates (history stays). Only one sheet shows at a time, so picking how often or what
 * time hides this one for a moment.
 *
 * More options holds the job's "Bring list" switch (family dinner ticket 04), for jobs that take
 * turns. It is saved after the job itself. Above it, once the group has households, "Turns go to:
 * Each household / Each person" (family dinner ticket 03); new jobs start on each household.
 */
export function JobEditSheet({
  group,
  job,
  run,
  bringListOn = false,
  setBringList,
  onClose,
}: {
  group: GroupDetails;
  /** null: a new job. */
  job: JobView | null;
  run: RunCommand;
  /** The job's "Bring list" switch as saved. */
  bringListOn?: boolean;
  /** Saves the switch; resolves to an error message or null. Without it the switch is hidden. */
  setBringList?: (responsibilityId: string, on: boolean) => Promise<string | null>;
  onClose: () => void;
}) {
  const { colors, space } = useTheme();
  const [bringList, setBringListDraft] = useState(bringListOn);
  const [moreOpen, setMoreOpen] = useState(false);
  // "Turns go to" (ADR 0010): hidden while the group has no households.
  const hasHouseholds = group.state.households.length > 0;
  const savedTurnsGoTo: TurnsGoTo =
    (job && group.state.responsibilities.find((r) => r.id === job.responsibilityId)?.turnsGoTo) ||
    (hasHouseholds ? 'household' : 'person');
  const [turnsGoTo, setTurnsGoTo] = useState<TurnsGoTo>(savedTurnsGoTo);
  const today = useMemo(() => todayIn(group.timeZone, new Date()), [group.timeZone]);
  const [draft, setDraft] = useState<JobDraft>(() => job?.draft ?? newJobDraft(today));
  const [picking, setPicking] = useState<'repeat' | 'time' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runAll(commands: Parameters<RunCommand>[0][], action: Parameters<RunCommand>[1]): Promise<boolean> {
    for (const command of commands) {
      const failed = await run(command, action);
      if (failed) {
        setError(failed);
        return false;
      }
    }
    return true;
  }

  async function save() {
    const now = new Date();
    const check = checkJob(group.state, draft, job?.responsibilityId ?? null, group.timeZone, now);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    const commands = job
      ? jobEditCommands(group.state, job, draft, group.timeZone, now)
      : newJobCommands(group.state, draft, group.timeZone, now);
    // A job that doesn't take turns has no bring list.
    const wantBring = bringList && draft.type === 'turns';
    const bringChanged = !!setBringList && wantBring !== bringListOn;
    const turnsGoToChanged = hasHouseholds && draft.type === 'turns' && turnsGoTo !== savedTurnsGoTo;
    if (commands.length === 0 && !bringChanged && !turnsGoToChanged) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    let ok = await runAll(commands, job ? 'saveSeries' : 'saveResponsibility');
    const added = commands.find((c) => c.type === 'addResponsibility');
    const responsibilityId = job?.responsibilityId ?? (added?.type === 'addResponsibility' ? added.responsibility.id : null);
    if (ok && turnsGoToChanged && responsibilityId) {
      ok = await runAll(
        [{ type: 'editResponsibility', responsibilityId, changes: { turnsGoTo } }],
        'saveResponsibility',
      );
    }
    if (ok && bringChanged && setBringList && responsibilityId) {
      const failed = await setBringList(responsibilityId, wantBring);
      if (failed) {
        setError(failed);
        ok = false;
      }
    }
    setBusy(false);
    if (!ok) return;
    onClose();
    showToast(job ? 'Job saved' : 'Job added. Turns are filled in.');
  }

  async function remove() {
    if (!job) return;
    setBusy(true);
    setError(null);
    const ok = await runAll(deleteJobCommands(job), 'removeResponsibility');
    setBusy(false);
    if (!ok) {
      setPicking(null);
      return;
    }
    onClose();
    showToast('Job deleted');
  }

  return (
    <>
      <Sheet
        visible={picking === null}
        busy={busy}
        onClose={onClose}
        overline={group.name}
        title={job ? 'Edit job' : 'Add a job'}
        footer={
          <>
            <Button label={job ? 'Save job' : 'Add job'} size="lg" loading={busy} onPress={save} />
            {job ? (
              <Button label="Delete job" variant="quiet" disabled={busy} onPress={() => setPicking('delete')} />
            ) : (
              <Button label="Cancel" variant="quiet" disabled={busy} onPress={onClose} />
            )}
          </>
        }>
        <JobRow
          job={draft}
          index={0}
          autoFocus={!job}
          onChange={(next) => {
            setDraft(next);
            setError(null);
          }}
          onPickRepeat={() => setPicking('repeat')}
          onPickTime={() => setPicking('time')}
        />
        {(setBringList || hasHouseholds) && draft.type === 'turns' ? (
          <View>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: moreOpen }}
              accessibilityLabel="More options"
              onPress={() => setMoreOpen((o) => !o)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, marginTop: space.xs }}>
              {moreOpen ? <ChevronDown size={18} color={colors.textSecondary} /> : <ChevronRight size={18} color={colors.textSecondary} />}
              <Text color="textSecondary" style={{ fontWeight: '800', fontSize: 14 }}>
                More options
              </Text>
            </Pressable>
            {moreOpen && hasHouseholds ? (
              <View style={{ gap: space.sm, marginBottom: space.md }}>
                <Text variant="subhead" style={{ fontWeight: '700' }}>
                  Turns go to
                </Text>
                <SegmentedControl
                  accessibilityLabel="Turns go to"
                  options={[
                    { value: 'household', label: 'Each household' },
                    { value: 'person', label: 'Each person' },
                  ]}
                  value={turnsGoTo}
                  onChange={setTurnsGoTo}
                />
              </View>
            ) : null}
            {moreOpen && setBringList ? (
              <SettingsList>
                <SwitchRow
                  icon={ClipboardList}
                  label="Contributions"
                  description="Hosts ask everyone to bring something."
                  value={bringList}
                  onValueChange={setBringListDraft}
                  disabled={busy}
                />
              </SettingsList>
            ) : null}
          </View>
        ) : null}
        {error ? <Notice>{error}</Notice> : null}
      </Sheet>
      <RepeatSheet
        visible={picking === 'repeat'}
        value={draft.repeat}
        today={today}
        onClose={() => setPicking(null)}
        onDone={(repeat) => {
          setDraft((d) => ({ ...d, repeat }));
          setPicking(null);
        }}
      />
      <TimeSheet
        visible={picking === 'time'}
        value={draft.time}
        onClose={() => setPicking(null)}
        onDone={(time) => {
          setDraft((d) => ({ ...d, time }));
          setPicking(null);
        }}
      />
      <ConfirmSheet
        visible={picking === 'delete'}
        title="Delete this job?"
        message="Its upcoming turns are removed. Past turns stay in the history."
        confirmLabel="Delete job"
        tone="destructive"
        loading={busy}
        error={error}
        onConfirm={remove}
        onCancel={() => setPicking(null)}
      />
    </>
  );
}
