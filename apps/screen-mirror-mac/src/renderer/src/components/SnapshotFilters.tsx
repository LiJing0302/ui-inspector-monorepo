import { useState } from 'react';
import Select from './Select';
import { platformLabel, type AppSnapshotMeta } from '@shared/verify';

export function identityText(snapshot?: { appName?: string; appCarrier?: AppSnapshotMeta['appCarrier']; platform?: AppSnapshotMeta['platform'] }): string {
  if (!snapshot?.appName || !snapshot.appCarrier || !snapshot.platform) return '应用信息不完整，请通过 SDK 重新上传';
  const carrier = snapshot.appCarrier === 'app' ? 'App' : snapshot.appCarrier === 'miniprogram' ? '小程序' : snapshot.appCarrier === 'h5' ? 'H5' : '';
  return `${snapshot.appName} · ${carrier} · ${platformLabel(snapshot.platform)}`;
}

type Filters = { appName: string; appCarrier: string; platform: string };
export function useSnapshotFilters(snapshots: AppSnapshotMeta[]) {
  const [filters, setFilters] = useState<Filters>({ appName: '', appCarrier: '', platform: '' });
  const matches = (snapshot?: AppSnapshotMeta) => {
    const values = { appName: snapshot?.appName || '__unknown', appCarrier: snapshot?.appCarrier || '__unknown', platform: snapshot?.platform || '__unknown' };
    return (Object.keys(filters) as (keyof Filters)[]).every(key => !filters[key] || filters[key] === values[key]);
  };
  const options = [...new Set(snapshots.map(snapshot => snapshot.appName).filter((name): name is string => Boolean(name)))].sort();
  const control = <div className="snapshot-filters" aria-label="应用筛选">
    {([
      ['appName', '应用', options.map(name => [name, name])],
      ['appCarrier', '应用形态', [['app', 'App'], ['miniprogram', '小程序'], ['h5', 'H5']]],
      ['platform', '系统', [['android', 'Android'], ['ios', 'iOS']]],
    ] as Array<[keyof Filters, string, string[][]]>).map(([key, label, choices]) => <Select key={key} className="snapshot-filter" label={`筛选${label}`} value={filters[key]}
      onChange={value => setFilters(current => ({ ...current, [key]: value }))}
      options={[{ value: '', label: `全部${label}` }, ...choices.map(([value, name]) => ({ value, label: name }))]} />)}
  </div>;
  return { matches, control };
}
