import React, { useMemo } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Circle, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { CriticalFacility, Issue } from '../types';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';

export interface SimpleMapIssue {
  id: string;
  type: string;
  locationName: string;
  latitude: number;
  longitude: number;
  severity: string;
  priorityScore: number;
  status: string;
  reports: number;
  wardName?: string;
}

interface MapComponentProps {
  issues: SimpleMapIssue[];
  facilities?: CriticalFacility[];
  height?: string;
  clusterEnabled?: boolean;
  monsoonOverlay?: boolean;
  center?: [number, number];
  zoom?: number;
  pickMode?: boolean;
  pickedLocation?: [number, number] | null;
  onPickLocation?: (lat: number, lng: number) => void;
  disableDetailLink?: boolean;
}

function getCategoryGlyph(type: string): string {
  const t = type.toLowerCase();
  if (t.includes('pothole')) return 'P';
  if (t.includes('waterlog')) return 'W';
  if (t.includes('drain')) return 'D';
  if (t.includes('garbage')) return 'G';
  if (t.includes('streetlight')) return 'L';
  if (t.includes('leak')) return 'K';
  if (t.includes('footpath')) return 'F';
  return 'R';
}

function getSeverityColor(severity: string): string {
  const s = severity.toUpperCase();
  if (s === 'CRITICAL') return '#dc2626';
  if (s === 'HIGH') return '#d97706';
  if (s === 'MEDIUM') return '#0284c7';
  return '#059669';
}

function createIssueIcon(issue: SimpleMapIssue) {
  const color = getSeverityColor(issue.severity);
  const glyph = getCategoryGlyph(issue.type);
  const pulse = issue.severity === 'CRITICAL' ? 'animation: pulse-ring 2s infinite ease-in-out;' : '';
  return L.divIcon({
    html: `
      <div style="position:relative;width:34px;height:34px;display:flex;align-items:center;justify-content:center;">
        <div style="position:absolute;width:34px;height:34px;border-radius:50%;background:${color}33;${pulse}"></div>
        <div style="position:relative;width:26px;height:26px;border-radius:50%;background:${color};border:2px solid #ffffff;box-shadow:0 3px 10px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:11px;">
          ${glyph}
        </div>
      </div>`,
    className: '',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -18],
  });
}

function createClusterIcon(count: number, hasCritical: boolean) {
  const bg = hasCritical ? '#b91c1c' : '#0f172a';
  return L.divIcon({
    html: `<div style="width:40px;height:40px;border-radius:50%;background:${bg};border:3px solid #38bdf8;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;box-shadow:0 4px 12px rgba(0,0,0,0.35);">${count}</div>`,
    className: '',
    iconSize: [40, 40],
    iconAnchor: [20, 20],
  });
}

function createFacilityIcon(type: CriticalFacility['type']) {
  const label = type === 'HOSPITAL' ? 'H' : type === 'FIRE_STATION' ? 'F' : type === 'SCHOOL' ? 'S' : 'E';
  const bg = type === 'HOSPITAL' ? '#be123c' : type === 'FIRE_STATION' ? '#ea580c' : '#1e3a8a';
  return L.divIcon({
    html: `<div style="width:28px;height:28px;border-radius:6px;background:${bg};border:2px solid #fff;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:12px;box-shadow:0 2px 8px rgba(0,0,0,0.35);">${label}</div>`,
    className: '',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

function createPickedIcon() {
  return L.divIcon({
    html: `<div style="width:22px;height:22px;border-radius:50%;background:#0d9488;border:3px solid #fff;box-shadow:0 0 0 5px rgba(13,148,136,0.3);"></div>`,
    className: '',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

const MapClickHandler: React.FC<{ onPick?: (lat: number, lng: number) => void }> = ({ onPick }) => {
  useMapEvents({
    click(e) {
      if (onPick) onPick(Number(e.latlng.lat.toFixed(5)), Number(e.latlng.lng.toFixed(5)));
    },
  });
  return null;
};

interface ClusterBucket {
  key: string;
  lat: number;
  lng: number;
  items: SimpleMapIssue[];
}

export const MapComponent: React.FC<MapComponentProps> = ({
  issues,
  facilities = [],
  height = '440px',
  clusterEnabled = false,
  monsoonOverlay = false,
  center = [12.962, 77.63],
  zoom = 12,
  pickMode = false,
  pickedLocation = null,
  onPickLocation,
  disableDetailLink = false,
}) => {
  const navigate = useNavigate();

  const clusters = useMemo<ClusterBucket[]>(() => {
    if (!clusterEnabled) return [];
    const buckets: ClusterBucket[] = [];
    for (const iss of issues) {
      const existing = buckets.find(
        (b) => Math.abs(b.lat - iss.latitude) < 0.008 && Math.abs(b.lng - iss.longitude) < 0.008
      );
      if (existing) {
        existing.items.push(iss);
        existing.lat = existing.items.reduce((s, x) => s + x.latitude, 0) / existing.items.length;
        existing.lng = existing.items.reduce((s, x) => s + x.longitude, 0) / existing.items.length;
      } else {
        buckets.push({ key: iss.id, lat: iss.latitude, lng: iss.longitude, items: [iss] });
      }
    }
    return buckets;
  }, [issues, clusterEnabled]);

  return (
    <div
      className="relative w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-sm"
      style={{ height }}
    >
      <MapContainer center={center} zoom={zoom} scrollWheelZoom className="h-full w-full">
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        {pickMode && <MapClickHandler onPick={onPickLocation} />}

        {pickMode && pickedLocation && (
          <Marker position={pickedLocation} icon={createPickedIcon()}>
            <Popup>
              <div className="text-xs font-medium">
                Selected Location<br />
                {pickedLocation[0]}, {pickedLocation[1]}
              </div>
            </Popup>
          </Marker>
        )}

        {monsoonOverlay &&
          issues
            .filter((i) => ['Waterlogging', 'Drainage Blockage'].includes(i.type) || i.severity === 'CRITICAL')
            .map((i) => (
              <Circle
                key={`rain-${i.id}`}
                center={[i.latitude, i.longitude]}
                radius={['Waterlogging', 'Drainage Blockage'].includes(i.type) ? 750 : 400}
                pathOptions={{
                  color: '#0284c7',
                  fillColor: '#0284c7',
                  fillOpacity: 0.16,
                  dashArray: '5,5',
                  weight: 1.5,
                }}
              />
            ))}

        {facilities.map((fac) => (
          <Marker key={fac.id} position={[fac.latitude, fac.longitude]} icon={createFacilityIcon(fac.type)}>
            <Popup>
              <div className="space-y-1 text-xs min-w-[180px]">
                <span className="font-bold block text-slate-900 dark:text-white">{fac.name}</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                  {fac.type.replace(/_/g, ' ')} · {fac.corridorName}
                </span>
              </div>
            </Popup>
          </Marker>
        ))}

        {clusterEnabled
          ? clusters.map((b) =>
              b.items.length === 1 ? (
                <Marker
                  key={b.items[0].id}
                  position={[b.items[0].latitude, b.items[0].longitude]}
                  icon={createIssueIcon(b.items[0])}
                >
                  <Popup minWidth={230}>
                    <IssuePopupBody issue={b.items[0]} navigate={navigate} disableLink={disableDetailLink} />
                  </Popup>
                </Marker>
              ) : (
                <Marker
                  key={`cluster-${b.key}`}
                  position={[b.lat, b.lng]}
                  icon={createClusterIcon(
                    b.items.length,
                    b.items.some((x) => x.severity === 'CRITICAL')
                  )}
                >
                  <Popup minWidth={240}>
                    <div className="space-y-2 text-xs">
                      <p className="font-bold text-slate-900 dark:text-white">
                        Cluster: {b.items.length} nearby incidents
                      </p>
                      <div className="space-y-1.5 max-h-40 overflow-y-auto">
                        {b.items.map((it) => (
                          <div
                            key={it.id}
                            className="flex items-center justify-between gap-2 p-1.5 rounded bg-slate-100 dark:bg-slate-800"
                          >
                            <span className="font-medium truncate">
                              {it.id} · {it.type}
                            </span>
                            {!disableDetailLink && (
                              <button
                                onClick={() => navigate(`/issues/${it.id}`)}
                                className="text-blue-700 dark:text-sky-400 font-semibold shrink-0"
                              >
                                Open
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </Popup>
                </Marker>
              )
            )
          : issues.map((issue) => (
              <Marker
                key={issue.id}
                position={[issue.latitude, issue.longitude]}
                icon={createIssueIcon(issue)}
              >
                <Popup minWidth={230}>
                  <IssuePopupBody issue={issue} navigate={navigate} disableLink={disableDetailLink} />
                </Popup>
              </Marker>
            ))}
      </MapContainer>

      {/* Legend */}
      <div className="absolute bottom-3 left-3 z-[400] bg-white/95 dark:bg-slate-900/95 backdrop-blur border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-[11px] shadow-md space-y-1">
        <div className="flex flex-wrap items-center gap-3 font-medium text-slate-700 dark:text-slate-300">
          <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-full bg-red-600 inline-block" /> Critical</span>
          <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-full bg-amber-600 inline-block" /> High</span>
          <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-full bg-sky-600 inline-block" /> Medium</span>
          <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-full bg-emerald-600 inline-block" /> Low</span>
        </div>
        <div className="text-[10px] text-slate-500 dark:text-slate-400">
          P=Pothole · D=Drain · W=Waterlog · G=Garbage · L=Light · K=Leak · F=Footpath
          {facilities.length > 0 && ' · [H]=Hospital [F]=Fire [S]=School'}
        </div>
      </div>
    </div>
  );
};

const IssuePopupBody: React.FC<{
  issue: SimpleMapIssue;
  navigate: ReturnType<typeof useNavigate>;
  disableLink: boolean;
}> = ({ issue, navigate, disableLink }) => (
  <div className="space-y-2 text-xs min-w-[215px]">
    <div className="flex items-center justify-between gap-2">
      <span className="font-bold text-slate-900 dark:text-white">{issue.type}</span>
      <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
        {issue.id}
      </span>
    </div>
    <p className="text-slate-600 dark:text-slate-300 leading-snug">{issue.locationName}</p>
    <div className="grid grid-cols-3 gap-1.5 text-center bg-slate-50 dark:bg-slate-800/80 p-1.5 rounded-lg border border-slate-200 dark:border-slate-700">
      <div>
        <div className="text-[9px] text-slate-500 uppercase">Priority</div>
        <div className="font-bold text-blue-700 dark:text-sky-400">{issue.priorityScore}</div>
      </div>
      <div>
        <div className="text-[9px] text-slate-500 uppercase">Reports</div>
        <div className="font-bold">{issue.reports}</div>
      </div>
      <div>
        <div className="text-[9px] text-slate-500 uppercase">Status</div>
        <div className="font-semibold text-[10px]">{issue.status.replace(/_/g, ' ')}</div>
      </div>
    </div>
    {!disableLink && (
      <button
        onClick={() => navigate(`/issues/${issue.id}`)}
        className="w-full py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold flex items-center justify-center gap-1"
      >
        Open Incident <ArrowUpRight className="h-3.5 w-3.5" />
      </button>
    )}
  </div>
);

export type { Issue };
