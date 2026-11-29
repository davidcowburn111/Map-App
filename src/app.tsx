import { useEffect } from 'preact/hooks';
import { MapView } from './ui/MapView';
import { sheet, tab, toast, mapRef, type Tab } from './state/ui';
import { PlaceSheet } from './ui/sheets/PlaceSheet';
import { SpotSheet } from './ui/sheets/SpotSheet';
import { SpotForm } from './ui/sheets/SpotForm';
import { LayersSheet } from './ui/sheets/LayersSheet';
import { SearchSheet } from './ui/sheets/SearchSheet';
import { SaveAreaSheet } from './ui/sheets/SaveAreaSheet';
import { TripsScreen } from './ui/screens/TripsScreen';
import { StatsScreen } from './ui/screens/StatsScreen';
import { MoreScreen } from './ui/screens/MoreScreen';
import { TimelineScreen } from './ui/screens/TimelineScreen';
import { Icon } from './ui/components/Icon';
import { settings, marks, spots } from './state/store';
import { ShareImageModal } from './ui/ShareImageModal';
import { PasswordRecoveryModal } from './ui/account/AccountCard';
import { shareImageReq, isWide } from './state/ui';
import { downloadApk, nativeUpdate } from './native';

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'map', label: 'Map', icon: 'map' },
  { id: 'timeline', label: 'Timeline', icon: 'calendar' },
  { id: 'trips', label: 'Trips', icon: 'route' },
  { id: 'stats', label: 'Stats', icon: 'chart' },
  { id: 'more', label: 'More', icon: 'more' },
];

export function App() {
  const s = sheet.value;
  const t = toast.value;

  // Back button closes the open sheet instead of leaving the app.
  useEffect(() => {
    const onPop = () => {
      if (sheet.value) {
        sheet.value = null;
        mapRef.current?.select(null, null);
        history.pushState(null, '');
      } else if (tab.value !== 'map') {
        tab.value = 'map';
        history.pushState(null, '');
      }
    };
    history.pushState(null, '');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const overdue = (() => {
    const st = settings.value;
    if (marks.value.length + spots.value.length < 5) return false;
    return !st.lastBackupAt || Date.now() - st.lastBackupAt > st.backupReminderDays * 864e5;
  })();

  return (
    <div class="app">
      <main class={`stage tab-${tab.value}`}>
        <MapView />
        {tab.value === 'timeline' && <TimelineScreen />}
        {tab.value === 'trips' && <TripsScreen />}
        {tab.value === 'stats' && <StatsScreen />}
        {tab.value === 'more' && <MoreScreen />}
      </main>

      {(tab.value === 'map' || isWide.value) && s && (
        <>
          {s.type === 'place' && <PlaceSheet key={`${s.layer}:${s.id}`} layer={s.layer} id={s.id} name={s.name} />}
          {s.type === 'spot' && <SpotSheet key={s.id} id={s.id} />}
          {s.type === 'spotForm' && <SpotForm key={`${s.id ?? 'new'}:${s.lng}:${s.lat}`} {...s} />}
          {s.type === 'layers' && <LayersSheet />}
          {s.type === 'search' && <SearchSheet />}
          {s.type === 'saveArea' && <SaveAreaSheet />}
        </>
      )}

      {nativeUpdate.value && (
        <div class="update-banner" role="status" data-testid="update-banner">
          <span>A new version of Roamlog is ready to install.</span>
          <button class="btn small primary" onClick={downloadApk}>
            Update
          </button>
          <button class="icon-btn small" aria-label="Later" onClick={() => (nativeUpdate.value = null)}>
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      {shareImageReq.value && <ShareImageModal key={`${shareImageReq.value.extent}:${shareImageReq.value.tripId ?? ''}`} />}
      <PasswordRecoveryModal />

      {t && (
        <div class={`toast ${s && tab.value === 'map' ? 'top' : ''}`} role="status" key={t.id}>
          <span>{t.msg}</span>
          {t.action && (
            <button
              class="btn small"
              onClick={() => {
                t.action!.run();
                toast.value = null;
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      )}

      <nav class="tabbar">
        {TABS.map((x) => (
          <button
            class={tab.value === x.id ? 'on' : ''}
            onClick={() => {
              // On a computer, tapping the open panel's tab again closes the panel.
              const reselect = x.id === tab.value && x.id !== 'map' && isWide.value;
              tab.value = reselect ? 'map' : x.id;
              if (x.id !== 'map' && !isWide.value) sheet.value = null;
            }}
            data-testid={`tab-${x.id}`}
          >
            <Icon name={x.icon} size={22} />
            <span>{x.label}</span>
            {x.id === 'more' && overdue && <i class="badge" title="Backup overdue" />}
          </button>
        ))}
      </nav>
    </div>
  );
}
