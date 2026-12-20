import React, { useCallback, useEffect, useState } from 'react';
import { copyToClipboard } from './clipboard';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { QrCodeSvg } from './QrCodeSvg';

export interface PairedMobileDeviceView {
  deviceId: string;
  hubUrl: string;
  deviceLabel: string;
  allowAutoPublish: boolean;
  status: 'active' | 'revoked';
  createdAt: string;
  updatedAt: string;
  lastSyncedAt?: string;
}

export interface MobilePairingResultView {
  device: PairedMobileDeviceView;
  pairingUrl: string;
  pairingPin: string;
}

export interface MobileSyncSummaryView {
  hubUrl: string;
  snapshotPushed: boolean;
  snapshotVersion?: number;
  commandsProcessed: number;
  commandsRejected: number;
  autoPublishTriggered: boolean;
  errors: string[];
}

interface MobileCompanionPanelProps {
  activePersonaId: string;
  knownHubUrls: string[];
  onListDevices: () => Promise<PairedMobileDeviceView[]>;
  onPairDevice: (opts: {
    hubUrl: string;
    deviceLabel: string;
    allowAutoPublish: boolean;
  }) => Promise<MobilePairingResultView>;
  onRevokeDevice: (deviceId: string) => Promise<boolean>;
  onSyncNow: () => Promise<MobileSyncSummaryView[]>;
  onSynced?: () => Promise<void> | void;
}

export const MobileCompanionPanel: React.FC<MobileCompanionPanelProps> = ({
  activePersonaId,
  knownHubUrls,
  onListDevices,
  onPairDevice,
  onRevokeDevice,
  onSyncNow,
  onSynced,
}) => {
  const [devices, setDevices] = useState<PairedMobileDeviceView[]>([]);
  const [hubUrl, setHubUrl] = useState(knownHubUrls[0] || 'https://webring.lines2code.com');
  const [deviceLabel, setDeviceLabel] = useState('My Phone');
  const [allowAutoPublish, setAllowAutoPublish] = useState(true);
  const [pairing, setPairing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [activePairing, setActivePairing] = useState<MobilePairingResultView | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const list = await onListDevices();
      setDevices(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }, [onListDevices]);

  useEffect(() => {
    void refresh();
  }, [activePersonaId, refresh]);

  useEffect(() => {
    if (!hubUrl && knownHubUrls[0]) setHubUrl(knownHubUrls[0]);
  }, [knownHubUrls, hubUrl]);

  const handlePair = async () => {
    setPairing(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await onPairDevice({
        hubUrl: hubUrl.trim(),
        deviceLabel: deviceLabel.trim() || 'My Phone',
        allowAutoPublish,
      });
      setActivePairing(res);
      setStatusMsg(
        `Paired "${res.device.deviceLabel}". Scan the QR code with your phone camera to open the Mobile PWA.`
      );
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setPairing(false);
    }
  };

  const handleRevoke = async (deviceId: string) => {
    setErrorMsg(null);
    try {
      await onRevokeDevice(deviceId);
      if (activePairing?.device.deviceId === deviceId) setActivePairing(null);
      setStatusMsg('Device revoked. It can no longer pull snapshots or queue commands.');
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const results = await onSyncNow();
      const totalCmds = results.reduce((sum, r) => sum + r.commandsProcessed, 0);
      const autoPub = results.some((r) => r.autoPublishTriggered);
      const errs = results.flatMap((r) => r.errors);
      if (errs.length > 0) {
        setErrorMsg(errs.join('; '));
      } else {
        setStatusMsg(
          `Synced mobile bridge (${totalCmds} command${totalCmds === 1 ? '' : 's'} applied${
            autoPub ? ', auto-publish triggered' : ''
          }).`
        );
      }
      await refresh();
      if (onSynced) await onSynced();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  };

  const activeDevices = devices.filter((d) => d.status === 'active');

  return (
    <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-indigo-400" />
            Mobile Companion (Zero-Trust Hub PWA)
          </h3>
          <p className="text-xs text-slate-400 mt-0.5 max-w-2xl">
            Read your encrypted Neighborhood Feed and post, reply, or update your Now status from your phone—even when your laptop is asleep. Your master key never leaves this computer.
          </p>
        </div>
        {activeDevices.length > 0 && (
          <button
            type="button"
            onClick={() => void handleSync()}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing…' : 'Sync Mobile Bridge Now'}
          </button>
        )}
      </div>

      <div className="rounded-lg bg-emerald-950/30 border border-emerald-500/30 p-2.5 text-[11px] text-emerald-200 flex items-start gap-2">
        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        <span>
          <strong>End-to-End Encrypted:</strong> Feed snapshots and queued mobile actions are encrypted with AES-256-GCM before reaching the Hub. Pairing keys travel only inside the QR code&apos;s <code className="text-emerald-300">#pair=</code> fragment (never sent to the Hub server).
        </span>
      </div>

      {(statusMsg || errorMsg) && (
        <div
          className={`rounded-lg p-2.5 text-xs flex items-center gap-2 border ${
            errorMsg
              ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
              : 'bg-indigo-950/40 border-indigo-500/40 text-indigo-200'
          }`}
        >
          {errorMsg ? (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-indigo-400 shrink-0" />
          )}
          <span>{errorMsg || statusMsg}</span>
        </div>
      )}

      {/* Pair a New Phone */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
        <div className="sm:col-span-5">
          <label className="block text-[11px] font-semibold text-slate-300 mb-1">
            Webring Hub URL (with `mobile-bridge`)
          </label>
          <input
            type="url"
            value={hubUrl}
            onChange={(e) => setHubUrl(e.target.value)}
            placeholder="https://webring.lines2code.com"
            list="mobile-bridge-hubs"
            className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-white"
          />
          <datalist id="mobile-bridge-hubs">
            {knownHubUrls.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
        </div>

        <div className="sm:col-span-4">
          <label className="block text-[11px] font-semibold text-slate-300 mb-1">Device Label</label>
          <input
            type="text"
            value={deviceLabel}
            onChange={(e) => setDeviceLabel(e.target.value)}
            placeholder="My iPhone"
            className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
          />
        </div>

        <div className="sm:col-span-3">
          <button
            type="button"
            onClick={() => void handlePair()}
            disabled={pairing || !hubUrl.trim()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white transition"
          >
            <QrCode className="w-3.5 h-3.5" />
            {pairing ? 'Pairing…' : 'Generate Pairing QR'}
          </button>
        </div>
      </div>

      <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
        <input
          type="checkbox"
          checked={allowAutoPublish}
          onChange={(e) => setAllowAutoPublish(e.target.checked)}
          className="rounded border-slate-600 bg-slate-900 text-indigo-500"
        />
        Allow this phone to auto-publish new posts, replies, and Now updates when Desktop Studio syncs
      </label>

      {/* Active Pairing QR Code */}
      {activePairing && (
        <div className="rounded-xl bg-slate-950 border border-cyan-500/40 p-4 flex flex-col sm:flex-row items-center gap-5">
          <div className="bg-white p-3 rounded-xl shrink-0">
            <QrCodeSvg value={activePairing.pairingUrl} size={180} />
          </div>
          <div className="space-y-2 text-xs text-slate-300 min-w-0 flex-1">
            <div className="font-bold text-white text-sm">
              Scan with your phone camera ({activePairing.device.deviceLabel})
            </div>
            <p className="text-slate-400">
              1. Scan this QR code on iOS or Android to open the Hub PWA.<br />
              2. Confirm the 6-digit PIN: <strong className="font-mono text-cyan-300 text-sm">{activePairing.pairingPin}</strong>.<br />
              3. Tap <strong>Add to Home Screen</strong> for a native app experience.
            </p>
            <button
              type="button"
              onClick={() => {
                void copyToClipboard(activePairing.pairingUrl);
                setStatusMsg('Copied private pairing link to clipboard (keep secret!).');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-700"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy Private Pairing Link
            </button>
          </div>
        </div>
      )}

      {/* Paired Devices List */}
      {devices.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-slate-800">
          <div className="text-xs font-bold text-slate-300">
            Paired Devices ({activeDevices.length} active)
          </div>
          <div className="space-y-2">
            {devices.map((d) => (
              <div
                key={d.deviceId}
                className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white truncate">{d.deviceLabel}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                        d.status === 'active'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {d.status}
                    </span>
                    {d.allowAutoPublish && d.status === 'active' && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                        Auto-Publish
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                    {d.hubUrl} · {d.deviceId}
                    {d.lastSyncedAt ? ` · synced ${d.lastSyncedAt.slice(0, 16).replace('T', ' ')}` : ''}
                  </div>
                </div>
                {d.status === 'active' && (
                  <button
                    type="button"
                    onClick={() => void handleRevoke(d.deviceId)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-300 text-[11px] font-semibold shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
