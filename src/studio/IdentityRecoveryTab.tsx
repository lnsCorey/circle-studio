import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  GuardianCoSignature,
  SocialRecoveryCertificate,
  SocialRecoveryPolicy,
  SocialRecoveryRequest,
} from '../shared/schema';

export interface GuardianHealthEntryView {
  did: string;
  siteUrl: string;
  displayName: string;
  status: 'healthy' | 'quiet' | 'unreachable' | 'key-changed' | 'unverified';
  lastVerifiedAt?: string;
  consecutiveFailures: number;
  inactiveActiveDays: number;
  detail: string;
}

export interface GuardianHealthReportView {
  hasPolicy: boolean;
  threshold: number;
  totalGuardians: number;
  healthyCount: number;
  quorumStatus: 'none' | 'healthy' | 'degraded' | 'broken';
  cumulativeActiveDays: number;
  guardians: GuardianHealthEntryView[];
}

export interface EligibleGuardianFriend {
  did: string;
  siteUrl: string;
  displayName: string;
  publicKeyPem: string;
}

export interface PortableVaultMetaView {
  format: string;
  createdAt: string;
  personaLabel: string;
  displayName: string;
  siteUrl: string;
  did: string;
  publicKeyFingerprint: string;
  includesPublishCredentials: boolean;
}

export interface IdentityRecoveryApi {
  pickVaultExportPath?: () => Promise<string | null>;
  pickVaultImportPath?: () => Promise<string | null>;
  exportPortableVault?: (
    filePath: string,
    passphrase: string,
    options?: { includePublishCredentials?: boolean }
  ) => Promise<{ filePath: string; sizeBytes: number; meta: PortableVaultMetaView }>;
  inspectPortableVault?: (filePath: string) => Promise<PortableVaultMetaView>;
  restorePortableVault?: (
    filePath: string,
    passphrase: string,
    personaId?: string
  ) => Promise<{ safetyBackupPath: string; meta: PortableVaultMetaView; publicKeyFingerprint: string }>;
  rotateKeyToSeedPhrase?: (wordCount?: 12 | 24) => Promise<{
    phrase: string;
    publicKeyFingerprint: string;
    rotationCount: number;
  }>;
  previewSeedPhraseKey?: (phrase: string) => Promise<{
    valid: boolean;
    wordCount: number;
    publicKeyFingerprint?: string;
    error?: string;
  }>;
  restoreKeyFromSeedPhrase?: (phrase: string) => Promise<{
    publicKeyPem: string;
    publicKeyFingerprint: string;
  }>;
  getSocialRecoveryState?: () => Promise<{
    policy: SocialRecoveryPolicy | null;
    eligibleFriends: EligibleGuardianFriend[];
    health?: GuardianHealthReportView;
  }>;
  setSocialRecoveryPolicy?: (
    threshold: number,
    guardianSiteUrls: string[]
  ) => Promise<SocialRecoveryPolicy>;
  clearSocialRecoveryPolicy?: () => Promise<{ ok: boolean }>;
  createSocialRecoveryRequest?: (oldPublicKeyPem: string) => Promise<SocialRecoveryRequest>;
  coSignFriendRecoveryRequest?: (requestObj: unknown) => Promise<GuardianCoSignature>;
  applySocialRecoveryCertificate?: (certObj: unknown) => Promise<{
    certificate: SocialRecoveryCertificate;
    rotationCount: number;
  }>;
}

export interface IdentityRecoveryTabProps {
  api: IdentityRecoveryApi;
  activePersonaId: string;
  onRecovered: () => Promise<void> | void;
  onNotice: (notice: { kind: 'ok' | 'error'; text: string }) => void;
}

export const IdentityRecoveryTab: React.FC<IdentityRecoveryTabProps> = ({
  api,
  activePersonaId,
  onRecovered,
  onNotice,
}) => {
  const [busy, setBusy] = useState<string | null>(null);

  // Portable Vault Export state
  const [exportPass, setExportPass] = useState('');
  const [exportPassConfirm, setExportPassConfirm] = useState('');
  const [includeCreds, setIncludeCreds] = useState(false);

  // Portable Vault Restore state
  const [importPath, setImportPath] = useState<string | null>(null);
  const [importMeta, setImportMeta] = useState<PortableVaultMetaView | null>(null);
  const [importPass, setImportPass] = useState('');

  // Seed Phrase state
  const [wordCount, setWordCount] = useState<12 | 24>(12);
  const [generatedPhrase, setGeneratedPhrase] = useState<{
    phrase: string;
    fingerprint: string;
    rotationCount: number;
  } | null>(null);
  const [restorePhrase, setRestorePhrase] = useState('');
  const [phrasePreview, setPhrasePreview] = useState<{
    valid: boolean;
    wordCount: number;
    publicKeyFingerprint?: string;
    error?: string;
  } | null>(null);

  // Social Recovery (M-of-N Guardians) state
  const [recoveryPolicy, setRecoveryPolicy] = useState<SocialRecoveryPolicy | null>(null);
  const [guardianHealth, setGuardianHealth] = useState<GuardianHealthReportView | null>(null);
  const [eligibleFriends, setEligibleFriends] = useState<EligibleGuardianFriend[]>([]);
  const [selectedGuardians, setSelectedGuardians] = useState<string[]>([]);
  const [guardianThreshold, setGuardianThreshold] = useState<number>(2);

  // Recover a lost key (replacement device)
  const [lostOldPublicKeyPem, setLostOldPublicKeyPem] = useState('');
  const [generatedRequest, setGeneratedRequest] = useState<SocialRecoveryRequest | null>(null);
  const [oldPolicyJson, setOldPolicyJson] = useState('');
  const [incomingCoSigJson, setIncomingCoSigJson] = useState('');
  const [collectedCoSigs, setCollectedCoSigs] = useState<GuardianCoSignature[]>([]);

  // Co-sign a friend's recovery request (guardian side)
  const [friendRequestJson, setFriendRequestJson] = useState('');
  const [producedCoSig, setProducedCoSig] = useState<GuardianCoSignature | null>(null);
  const [showPolicyJsonModal, setShowPolicyJsonModal] = useState(false);
  const [policyCopied, setPolicyCopied] = useState(false);

  const copyTextReliable = async (text: string, successText: string): Promise<boolean> => {
    try {
      const studioApi = (window as unknown as { studioApi?: { copyText?: (t: string) => Promise<unknown> } }).studioApi;
      if (studioApi?.copyText) {
        await studioApi.copyText(text);
        onNotice({ kind: 'ok', text: successText });
        return true;
      }
    } catch {
      // fall through to browser clipboard
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        onNotice({ kind: 'ok', text: successText });
        return true;
      }
    } catch {
      // fall through to execCommand
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) {
        onNotice({ kind: 'ok', text: successText });
        return true;
      }
    } catch {
      // ignore
    }
    onNotice({ kind: 'error', text: 'Could not access clipboard automatically — click View JSON to copy manually.' });
    return false;
  };

  const loadSocialRecoveryState = async () => {
    if (!api.getSocialRecoveryState) return;
    try {
      const state = await api.getSocialRecoveryState();
      setRecoveryPolicy(state.policy);
      setGuardianHealth(state.health || null);
      setEligibleFriends(state.eligibleFriends);
      if (state.policy) {
        setSelectedGuardians(state.policy.guardians.map((g) => g.siteUrl));
        setGuardianThreshold(state.policy.threshold);
      } else {
        setSelectedGuardians([]);
        setGuardianThreshold(Math.min(2, Math.max(1, state.eligibleFriends.length)));
      }
    } catch {
      // Ignore if older preload
    }
  };

  useEffect(() => {
    void loadSocialRecoveryState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePersonaId]);

  const toggleGuardian = (siteUrl: string) => {
    setSelectedGuardians((prev) => {
      const next = prev.includes(siteUrl) ? prev.filter((u) => u !== siteUrl) : [...prev, siteUrl];
      if (next.length > 0 && guardianThreshold > next.length) {
        setGuardianThreshold(next.length);
      }
      return next;
    });
  };

  const handleSaveRecoveryPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api.setSocialRecoveryPolicy) return;
    if (selectedGuardians.length === 0) {
      onNotice({ kind: 'error', text: 'Select at least 1 trusted friend as a Recovery Guardian.' });
      return;
    }
    setBusy('recovery-save-policy');
    try {
      const policy = await api.setSocialRecoveryPolicy(guardianThreshold, selectedGuardians);
      setRecoveryPolicy(policy);
      onNotice({
        kind: 'ok',
        text: `Signed ${policy.threshold}-of-${policy.guardians.length} Social Recovery policy saved. Publish your site so it appears in /.well-known/did.json.`,
      });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleClearRecoveryPolicy = async () => {
    if (!api.clearSocialRecoveryPolicy) return;
    const ok = window.confirm('Remove your Social Recovery policy from this persona?');
    if (!ok) return;
    setBusy('recovery-clear-policy');
    try {
      await api.clearSocialRecoveryPolicy();
      setRecoveryPolicy(null);
      setSelectedGuardians([]);
      onNotice({ kind: 'ok', text: 'Social Recovery policy cleared. Publish your site to update did.json.' });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleCreateRecoveryRequest = async () => {
    if (!api.createSocialRecoveryRequest) return;
    if (!lostOldPublicKeyPem.trim()) {
      onNotice({ kind: 'error', text: 'Paste your lost key’s Ed25519 public key PEM first.' });
      return;
    }
    setBusy('recovery-create-req');
    try {
      const req = await api.createSocialRecoveryRequest(lostOldPublicKeyPem);
      setGeneratedRequest(req);
      setCollectedCoSigs([]);
      onNotice({
        kind: 'ok',
        text: 'Generated signed SocialRecoveryRequest. Share the JSON below with your Recovery Guardians.',
      });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleAddCoSignature = () => {
    if (!incomingCoSigJson.trim()) return;
    try {
      const parsed = JSON.parse(incomingCoSigJson);
      const items: GuardianCoSignature[] = Array.isArray(parsed) ? parsed : [parsed];
      let added = 0;
      setCollectedCoSigs((prev) => {
        const next = [...prev];
        for (const item of items) {
          if (!item || typeof item.guardianDid !== 'string' || typeof item.proof?.signatureValue !== 'string') {
            throw new Error('JSON does not look like a valid GuardianCoSignature.');
          }
          if (!next.some((existing) => existing.guardianDid === item.guardianDid)) {
            next.push(item);
            added++;
          }
        }
        return next;
      });
      setIncomingCoSigJson('');
      onNotice({
        kind: 'ok',
        text: added > 0 ? `Added ${added} guardian co-signature(s).` : 'That guardian co-signature is already in the list.',
      });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Invalid co-signature JSON.' });
    }
  };

  const handleApplyRecoveryCertificate = async () => {
    if (!api.applySocialRecoveryCertificate || !generatedRequest) return;
    let parsedPolicy: SocialRecoveryPolicy;
    try {
      parsedPolicy = JSON.parse(oldPolicyJson) as SocialRecoveryPolicy;
    } catch {
      onNotice({ kind: 'error', text: 'Paste the valid signed SocialRecoveryPolicy JSON from your old did.json.' });
      return;
    }
    if (collectedCoSigs.length < (parsedPolicy.threshold || 1)) {
      onNotice({
        kind: 'error',
        text: `Need at least ${parsedPolicy.threshold} guardian co-signatures (currently have ${collectedCoSigs.length}).`,
      });
      return;
    }
    const cert: SocialRecoveryCertificate = {
      type: 'webring-social-recovery',
      did: generatedRequest.did,
      siteUrl: generatedRequest.siteUrl,
      oldPublicKeyPem: generatedRequest.oldPublicKeyPem,
      newPublicKeyPem: generatedRequest.newPublicKeyPem,
      requestedAt: generatedRequest.requestedAt,
      policy: parsedPolicy,
      signatures: collectedCoSigs,
    };
    setBusy('recovery-apply-cert');
    try {
      const res = await api.applySocialRecoveryCertificate(cert);
      await onRecovered();
      onNotice({
        kind: 'ok',
        text: `Verified & applied M-of-N SocialRecoveryCertificate (rotation chain length: ${res.rotationCount}). Publish your site so friends and Hubs automatically advance their TOFU pin!`,
      });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleCoSignFriendRequest = async () => {
    if (!api.coSignFriendRecoveryRequest) return;
    let parsedReq: unknown;
    try {
      parsedReq = JSON.parse(friendRequestJson);
    } catch {
      onNotice({ kind: 'error', text: 'Invalid JSON. Paste the full SocialRecoveryRequest JSON from your friend.' });
      return;
    }
    setBusy('recovery-cosign');
    try {
      const cosig = await api.coSignFriendRecoveryRequest(parsedReq);
      setProducedCoSig(cosig);
      onNotice({
        kind: 'ok',
        text: 'Co-signed your friend’s recovery request! Copy the GuardianCoSignature JSON below and send it back to them.',
      });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleExportVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api.pickVaultExportPath || !api.exportPortableVault) return;
    if (exportPass.length < 10) {
      onNotice({ kind: 'error', text: 'Vault passphrase must be at least 10 characters.' });
      return;
    }
    if (exportPass !== exportPassConfirm) {
      onNotice({ kind: 'error', text: 'Passphrases do not match.' });
      return;
    }
    const dest = await api.pickVaultExportPath();
    if (!dest) return;
    setBusy('export-vault');
    try {
      const res = await api.exportPortableVault(dest, exportPass, {
        includePublishCredentials: includeCreds,
      });
      setExportPass('');
      setExportPassConfirm('');
      onNotice({
        kind: 'ok',
        text: `Encrypted Portable Recovery Vault saved to ${res.filePath} (${Math.round(res.sizeBytes / 1024)} KB). Safe to store in iCloud, Google Drive, or USB.`,
      });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handlePickImportVault = async () => {
    if (!api.pickVaultImportPath || !api.inspectPortableVault) return;
    const picked = await api.pickVaultImportPath();
    if (!picked) return;
    try {
      const meta = await api.inspectPortableVault(picked);
      setImportPath(picked);
      setImportMeta(meta);
      setImportPass('');
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleRestoreVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importPath || !api.restorePortableVault) return;
    if (!importPass) {
      onNotice({ kind: 'error', text: 'Enter the vault passphrase.' });
      return;
    }
    const ok = window.confirm(
      `Restore "${importMeta?.displayName || 'this persona'}" and re-seal its Ed25519 identity key into this computer's OS keychain? A safety backup of the current database will be saved first.`
    );
    if (!ok) return;
    setBusy('restore-vault');
    try {
      const res = await api.restorePortableVault(importPath, importPass, activePersonaId);
      setImportPath(null);
      setImportMeta(null);
      setImportPass('');
      await onRecovered();
      onNotice({
        kind: 'ok',
        text: `Restored portable vault & re-sealed Ed25519 key (${res.publicKeyFingerprint.slice(0, 16)}…) into this machine's keychain.`,
      });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleRotateToSeed = async () => {
    if (!api.rotateKeyToSeedPhrase) return;
    const ok = window.confirm(
      `Rotate this persona's Ed25519 key to a new ${wordCount}-word deterministic recovery seed? Studio will sign a KeyRotationCertificate with your current key so friends and Hubs automatically trust the new key after you publish.`
    );
    if (!ok) return;
    setBusy('seed-rotate');
    try {
      const res = await api.rotateKeyToSeedPhrase(wordCount);
      setGeneratedPhrase({
        phrase: res.phrase,
        fingerprint: res.publicKeyFingerprint,
        rotationCount: res.rotationCount,
      });
      await onRecovered();
      onNotice({
        kind: 'ok',
        text: `Rotated to a ${wordCount}-word seed-backed key! Write down your phrase below and publish your site so peers advance their pinned key.`,
      });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handlePreviewSeed = async (value: string) => {
    setRestorePhrase(value);
    if (!api.previewSeedPhraseKey || !value.trim()) {
      setPhrasePreview(null);
      return;
    }
    const res = await api.previewSeedPhraseKey(value);
    setPhrasePreview(res);
  };

  const handleRestoreSeed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api.restoreKeyFromSeedPhrase || !phrasePreview?.valid) return;
    const ok = window.confirm(
      `Install the Ed25519 key derived from this ${phrasePreview.wordCount}-word recovery phrase (fingerprint ${phrasePreview.publicKeyFingerprint?.slice(0, 16)}…) into the active persona?`
    );
    if (!ok) return;
    setBusy('seed-restore');
    try {
      const res = await api.restoreKeyFromSeedPhrase(restorePhrase);
      setRestorePhrase('');
      setPhrasePreview(null);
      await onRecovered();
      onNotice({
        kind: 'ok',
        text: `Installed recovered Ed25519 key (${res.publicKeyFingerprint.slice(0, 16)}…) into this machine's keychain.`,
      });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/30 p-4 text-xs text-indigo-200 flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-indigo-300 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-white">Protect your Ed25519 identity across machines</p>
          <p className="text-indigo-100/85 mt-0.5">
            Raw SQLite backups keep your signing key sealed to this computer&apos;s OS keychain, so they
            cannot unlock your key on a brand-new machine. Use a <strong>Portable Recovery Vault</strong>{' '}
            (passphrase-encrypted AES-256-GCM) or a <strong>12/24-word Recovery Seed Phrase</strong> to
            survive hardware failure without losing your <code>did:web</code> identity.
          </p>
        </div>
      </div>

      {/* Section 1: Portable Encrypted Recovery Vault */}
      <section className="rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Lock className="w-4 h-4 text-emerald-400" />
            Portable Encrypted Recovery Vault (<code>.webring-vault</code>)
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            Exports your persona&apos;s SQLite database + Ed25519 signing key encrypted with{' '}
            <strong>AES-256-GCM + scrypt</strong>. Safe to sync to iCloud Drive, Google Drive, OneDrive,
            or a USB stick as an opaque encrypted file.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Export Vault */}
          <form
            onSubmit={handleExportVault}
            className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3"
          >
            <h4 className="text-xs uppercase tracking-wider font-semibold text-slate-300 flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              Export Portable Vault
            </h4>
            <div>
              <label htmlFor="vault-export-pass" className="block text-[11px] text-slate-400 mb-1">Vault Passphrase (min 10 chars)</label>
              <input
                id="vault-export-pass"
                type="password"
                required
                minLength={10}
                value={exportPass}
                onChange={(e) => setExportPass(e.target.value)}
                placeholder="Choose a strong passphrase…"
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
              />
            </div>
            <div>
              <label htmlFor="vault-export-pass-confirm" className="block text-[11px] text-slate-400 mb-1">Confirm Passphrase</label>
              <input
                id="vault-export-pass-confirm"
                type="password"
                required
                minLength={10}
                value={exportPassConfirm}
                onChange={(e) => setExportPassConfirm(e.target.value)}
                placeholder="Re-enter passphrase…"
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeCreds}
                onChange={(e) => setIncludeCreds(e.target.checked)}
                className="accent-indigo-500"
              />
              Also include publishing credentials (GitHub token / SFTP password)
            </label>
            <button
              type="submit"
              disabled={busy !== null}
              className="w-full px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {busy === 'export-vault' ? 'Encrypting & Exporting…' : 'Export .webring-vault'}
            </button>
          </form>

          {/* Restore Vault */}
          <form
            onSubmit={handleRestoreVault}
            className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3"
          >
            <h4 className="text-xs uppercase tracking-wider font-semibold text-slate-300 flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5 text-indigo-400" />
              Restore Portable Vault
            </h4>
            <button
              type="button"
              onClick={handlePickImportVault}
              className="w-full px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-100 font-semibold"
            >
              {importPath ? 'Choose a different .webring-vault…' : 'Select .webring-vault file…'}
            </button>

            {importMeta && (
              <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 text-[11px] space-y-1 text-slate-300">
                <div>
                  <span className="text-slate-400">Persona:</span>{' '}
                  <strong className="text-white">{importMeta.displayName || importMeta.personaLabel}</strong>
                </div>
                {importMeta.did && (
                  <div className="truncate">
                    <span className="text-slate-400">DID:</span>{' '}
                    <code className="text-indigo-300">{importMeta.did}</code>
                  </div>
                )}
                <div className="truncate">
                  <span className="text-slate-400">Key:</span>{' '}
                  <code className="text-emerald-300">{importMeta.publicKeyFingerprint.slice(0, 24)}…</code>
                </div>
              </div>
            )}

            {importPath && (
              <>
                <div>
                  <label htmlFor="vault-import-pass" className="block text-[11px] text-slate-400 mb-1">Vault Passphrase</label>
                  <input
                    id="vault-import-pass"
                    type="password"
                    required
                    value={importPass}
                    onChange={(e) => setImportPass(e.target.value)}
                    placeholder="Enter vault passphrase…"
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy !== null}
                  className="w-full px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {busy === 'restore-vault' ? 'Decrypting & Restoring…' : 'Decrypt & Restore Persona'}
                </button>
              </>
            )}
          </form>
        </div>
      </section>

      {/* Section 2: 12/24-Word Deterministic Ed25519 Seed Phrase */}
      <section className="rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-amber-400" />
            12 / 24-Word Recovery Seed Phrase (Deterministic Ed25519)
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            Derives your Ed25519 signing keypair deterministically from a human-readable word phrase.
            Write the words on paper — entering them on any new computer reproduces your exact signing key.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Rotate to Seed-Backed Key */}
          <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
            <h4 className="text-xs uppercase tracking-wider font-semibold text-slate-300 flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
              Switch / Rotate to a Seed-Backed Key
            </h4>
            <p className="text-xs text-slate-400">
              Generates a new recovery phrase and signs a <code>KeyRotationCertificate</code> with your
              current key so friends and Hubs automatically advance their TOFU pin on your next publish.
            </p>
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="seed-phrase-length" className="text-slate-400">Phrase length:</label>
              <select
                id="seed-phrase-length"
                value={wordCount}
                onChange={(e) => setWordCount(Number(e.target.value) === 24 ? 24 : 12)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
              >
                <option value={12}>12 words (standard)</option>
                <option value={24}>24 words (maximum entropy)</option>
              </select>
            </div>
            <button
              type="button"
              disabled={busy !== null}
              onClick={handleRotateToSeed}
              className="w-full px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <KeyRound className="w-3.5 h-3.5" />
              {busy === 'seed-rotate' ? 'Generating & Rotating…' : `Rotate to New ${wordCount}-Word Seed Key`}
            </button>

            {generatedPhrase && (
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/40 space-y-2">
                <p className="text-xs font-semibold text-amber-200 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  Write this phrase down now — Studio never stores it!
                </p>
                <pre className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-amber-100 whitespace-pre-wrap break-words select-all">
                  {generatedPhrase.phrase}
                </pre>
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
                  <span>
                    New key: <code className="text-emerald-300">{generatedPhrase.fingerprint.slice(0, 18)}…</code>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void copyTextReliable(
                        generatedPhrase.phrase,
                        'Copied recovery phrase to clipboard. Clear clipboard after saving offline!'
                      );
                    }}
                    className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 inline-flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" /> Copy
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Recover Key from Seed Phrase */}
          <form
            onSubmit={handleRestoreSeed}
            className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3"
          >
            <h4 className="text-xs uppercase tracking-wider font-semibold text-slate-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              Recover Identity Key from Seed Phrase
            </h4>
            <p className="text-xs text-slate-400">
              On a new computer, enter the exact 12- or 24-word phrase <strong>previously generated by Webring Studio</strong>{' '}
              (from Studio&apos;s built-in 512-word list) to recreate your Ed25519 signing key. To create a new phrase, use{' '}
              <strong>Generate &amp; Rotate</strong> on the left instead of typing a custom sentence or quote.
            </p>
            <textarea
              rows={3}
              value={restorePhrase}
              onChange={(e) => void handlePreviewSeed(e.target.value)}
              placeholder="Paste the 12 or 24 words generated by Webring Studio…"
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-white"
            />
            {phrasePreview && (
              <div
                className={`p-2.5 rounded-lg text-[11px] border ${
                  phrasePreview.valid
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                }`}
              >
                {phrasePreview.valid ? (
                  <>
                    Valid {phrasePreview.wordCount}-word phrase · Derived key fingerprint:{' '}
                    <code>{phrasePreview.publicKeyFingerprint?.slice(0, 24)}…</code>
                  </>
                ) : (
                  phrasePreview.error
                )}
              </div>
            )}
            <button
              type="submit"
              disabled={busy !== null || !phrasePreview?.valid}
              className="w-full px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <KeyRound className="w-3.5 h-3.5" />
              {busy === 'seed-restore' ? 'Installing Key…' : 'Restore Ed25519 Key from Phrase'}
            </button>
          </form>
        </div>
      </section>

      {/* Section 3: M-of-N Social Recovery (Trusted Friend Guardians) */}
      <section className="rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-sky-400" />
            M-of-N Social Recovery (Trusted Friend Guardians)
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            Last-resort protection if you lose both your computer and your backups. Designate{' '}
            <strong>N</strong> trusted friends (with pinned Ed25519 keys) as Recovery Guardians with
            threshold <strong>M</strong>. If your key is ever destroyed, <strong>M</strong> guardians
            co-sign a cryptographic handover to your new device so peers and Hubs automatically trust
            your new key.
          </p>
        </div>

        {/* 3A: Configure Guardians */}
        <form
          onSubmit={handleSaveRecoveryPolicy}
          className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs uppercase tracking-wider font-semibold text-slate-300 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
              1. Designate Your Recovery Guardians
            </h4>
            {recoveryPolicy && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-semibold">
                  Active: {recoveryPolicy.threshold}-of-{recoveryPolicy.guardians.length}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyTextReliable(
                      JSON.stringify(recoveryPolicy, null, 2),
                      'Copied signed SocialRecoveryPolicy JSON to clipboard.'
                    );
                    if (ok) {
                      setPolicyCopied(true);
                      setTimeout(() => setPolicyCopied(false), 2000);
                    }
                  }}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 inline-flex items-center gap-1"
                >
                  <Copy className="w-3 h-3" /> {policyCopied ? 'Copied ✓' : 'Copy Policy JSON'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowPolicyJsonModal(true)}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 inline-flex items-center gap-1"
                >
                  <Eye className="w-3 h-3" /> View JSON
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={handleClearRecoveryPolicy}
                  className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[11px] text-rose-200 inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" /> Clear
                </button>
              </div>
            )}
          </div>

          {guardianHealth && guardianHealth.hasPolicy && (
            <div
              className={`p-3 rounded-xl border text-xs space-y-2 ${
                guardianHealth.quorumStatus === 'broken'
                  ? 'bg-rose-500/10 border-rose-500/40 text-rose-200'
                  : guardianHealth.quorumStatus === 'degraded'
                    ? 'bg-amber-500/10 border-amber-500/40 text-amber-200'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold flex items-center gap-1.5">
                  {guardianHealth.quorumStatus === 'broken' ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                  ) : guardianHealth.quorumStatus === 'degraded' ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                  Guardian Heartbeat:{' '}
                  {guardianHealth.quorumStatus === 'broken'
                    ? `Quorum at risk (${guardianHealth.healthyCount}/${guardianHealth.totalGuardians} healthy, need ${guardianHealth.threshold})`
                    : guardianHealth.quorumStatus === 'degraded'
                      ? `Low redundancy (${guardianHealth.healthyCount}/${guardianHealth.totalGuardians} healthy, threshold ${guardianHealth.threshold})`
                      : `Healthy (${guardianHealth.healthyCount}/${guardianHealth.totalGuardians} verified, threshold ${guardianHealth.threshold})`}
                </span>
                <span className="text-[11px] opacity-80">
                  Sync-delta clock: {Math.floor(guardianHealth.cumulativeActiveDays)} active day
                  {Math.floor(guardianHealth.cumulativeActiveDays) === 1 ? '' : 's'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {guardianHealth.guardians.map((g) => (
                  <div
                    key={g.did}
                    className="flex items-start justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-950/60 border border-slate-800/80 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-200 truncate">{g.displayName}</div>
                      <div className="text-slate-400 truncate">{g.detail}</div>
                    </div>
                    <span
                      className={`shrink-0 px-1.5 py-0.5 rounded font-semibold ${
                        g.status === 'healthy'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : g.status === 'quiet'
                            ? 'bg-amber-500/20 text-amber-200'
                            : g.status === 'unverified'
                              ? 'bg-slate-700 text-slate-300'
                              : 'bg-rose-500/20 text-rose-200'
                      }`}
                    >
                      {g.status === 'healthy'
                        ? 'Healthy'
                        : g.status === 'quiet'
                          ? 'Quiet'
                          : g.status === 'unverified'
                            ? 'Pending sync'
                            : g.status === 'key-changed'
                              ? 'Key changed'
                              : 'Unreachable'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {eligibleFriends.length === 0 ? (
            <p className="text-xs text-slate-400">
              No friends with pinned Ed25519 keys yet. Add and sync trusted friends in your Ring first.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                {eligibleFriends.map((f) => {
                  const checked = selectedGuardians.includes(f.siteUrl);
                  return (
                    <label
                      key={f.did}
                      className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer transition ${
                        checked
                          ? 'bg-sky-500/10 border-sky-500/40 text-white'
                          : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleGuardian(f.siteUrl)}
                        className="mt-0.5 accent-sky-500"
                      />
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{f.displayName}</div>
                        <div className="text-[11px] text-slate-400 truncate">{f.siteUrl}</div>
                      </div>
                    </label>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <label htmlFor="guardian-threshold">Threshold (M of {selectedGuardians.length || 0}):</label>
                  <input
                    id="guardian-threshold"
                    type="number"
                    min={1}
                    max={Math.max(1, selectedGuardians.length)}
                    value={guardianThreshold}
                    onChange={(e) => setGuardianThreshold(Math.max(1, Number(e.target.value) || 1))}
                    className="w-16 px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white text-center"
                  />
                  <span className="text-[11px] text-slate-400">
                    ({selectedGuardians.length} guardian{selectedGuardians.length === 1 ? '' : 's'} selected)
                  </span>
                </div>
                <button
                  type="submit"
                  disabled={busy !== null || selectedGuardians.length === 0}
                  className="px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-600 text-white font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {busy === 'recovery-save-policy' ? 'Signing Policy…' : 'Sign & Save Guardian Policy'}
                </button>
              </div>
            </>
          )}
        </form>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* 3B: Recover a Lost Key (Replacement Device) */}
          <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
            <h4 className="text-xs uppercase tracking-wider font-semibold text-slate-300 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
              2. Recover a Lost Key (New Device)
            </h4>
            <p className="text-xs text-slate-400">
              On a replacement machine, paste your lost key&apos;s public key PEM (from your old{' '}
              <code>did.json</code>) to generate a signed request for your guardians.
            </p>
            <textarea
              rows={3}
              value={lostOldPublicKeyPem}
              onChange={(e) => setLostOldPublicKeyPem(e.target.value)}
              placeholder="-----BEGIN PUBLIC KEY-----&#10;...&#10;-----END PUBLIC KEY-----"
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-[11px] font-mono text-white"
            />
            <button
              type="button"
              disabled={busy !== null || !lostOldPublicKeyPem.trim()}
              onClick={handleCreateRecoveryRequest}
              className="w-full px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs disabled:opacity-50"
            >
              {busy === 'recovery-create-req' ? 'Generating…' : 'Generate Recovery Request JSON'}
            </button>

            {generatedRequest && (
              <div className="space-y-3 pt-2 border-t border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-amber-200">
                    Share this request with your guardians:
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void copyTextReliable(
                        JSON.stringify(generatedRequest, null, 2),
                        'Copied SocialRecoveryRequest JSON to clipboard.'
                      );
                    }}
                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 inline-flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" /> Copy Request
                  </button>
                </div>
                <pre className="p-2 rounded bg-slate-900 border border-slate-800 text-[10px] font-mono text-slate-300 max-h-24 overflow-auto">
                  {JSON.stringify(generatedRequest, null, 2)}
                </pre>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Paste your old signed <code>recoveryPolicy</code> JSON (from old <code>did.json</code>):
                  </label>
                  <textarea
                    rows={3}
                    value={oldPolicyJson}
                    onChange={(e) => setOldPolicyJson(e.target.value)}
                    placeholder='{"type":"webring-social-recovery-policy",...}'
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-[11px] font-mono text-white"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[11px] text-slate-400">
                    Add guardian co-signatures ({collectedCoSigs.length} collected):
                  </label>
                  <div className="flex gap-1.5">
                    <textarea
                      rows={2}
                      value={incomingCoSigJson}
                      onChange={(e) => setIncomingCoSigJson(e.target.value)}
                      placeholder='Paste GuardianCoSignature JSON from a friend…'
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-[11px] font-mono text-white"
                    />
                    <button
                      type="button"
                      onClick={handleAddCoSignature}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-100 inline-flex items-center gap-1 self-start"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add
                    </button>
                  </div>
                  {collectedCoSigs.length > 0 && (
                    <ul className="space-y-1">
                      {collectedCoSigs.map((cs) => (
                        <li
                          key={cs.guardianDid}
                          className="flex items-center justify-between text-[11px] px-2 py-1 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-200"
                        >
                          <span className="truncate">{cs.guardianDid}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setCollectedCoSigs((prev) =>
                                prev.filter((item) => item.guardianDid !== cs.guardianDid)
                              )
                            }
                            className="text-rose-300 hover:text-rose-200 ml-2"
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <button
                  type="button"
                  disabled={busy !== null || !oldPolicyJson.trim() || collectedCoSigs.length === 0}
                  onClick={handleApplyRecoveryCertificate}
                  className="w-full px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-700 text-white font-semibold text-xs disabled:opacity-50"
                >
                  {busy === 'recovery-apply-cert'
                    ? 'Verifying & Applying…'
                    : 'Verify & Apply SocialRecoveryCertificate'}
                </button>
              </div>
            )}
          </div>

          {/* 3C: Co-Sign a Friend's Recovery Request (As a Guardian) */}
          <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
            <h4 className="text-xs uppercase tracking-wider font-semibold text-slate-300 flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
              3. Co-Sign a Friend&apos;s Recovery Request
            </h4>
            <p className="text-xs text-slate-400">
              If a friend who named you as a Recovery Guardian lost their device, verify their
              identity out-of-band (voice/video/in-person), then paste their{' '}
              <code>SocialRecoveryRequest</code> JSON below to co-sign it with your key.
            </p>
            <textarea
              rows={5}
              value={friendRequestJson}
              onChange={(e) => setFriendRequestJson(e.target.value)}
              placeholder='Paste friend’s {"type":"webring-social-recovery-request",...} JSON here…'
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-[11px] font-mono text-white"
            />
            <button
              type="button"
              disabled={busy !== null || !friendRequestJson.trim()}
              onClick={handleCoSignFriendRequest}
              className="w-full px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <UserCheck className="w-3.5 h-3.5" />
              {busy === 'recovery-cosign' ? 'Co-Signing…' : 'Verify & Co-Sign as Guardian'}
            </button>

            {producedCoSig && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-emerald-200">
                    Send this GuardianCoSignature JSON back to your friend:
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void copyTextReliable(
                        JSON.stringify(producedCoSig, null, 2),
                        'Copied GuardianCoSignature JSON to clipboard.'
                      );
                    }}
                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-100 inline-flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" /> Copy
                  </button>
                </div>
                <pre className="p-2 rounded bg-slate-950 border border-slate-800 text-[10px] font-mono text-emerald-100 max-h-32 overflow-auto">
                  {JSON.stringify(producedCoSig, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>
      </section>

      {showPolicyJsonModal && recoveryPolicy && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="policy-json-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowPolicyJsonModal(false);
          }}
        >
          <div className="w-full max-w-2xl max-h-[85vh] bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-800">
              <h3 id="policy-json-modal-title" className="text-sm font-bold text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                Signed SocialRecoveryPolicy JSON
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyTextReliable(
                      JSON.stringify(recoveryPolicy, null, 2),
                      'Copied signed SocialRecoveryPolicy JSON to clipboard.'
                    );
                    if (ok) {
                      setPolicyCopied(true);
                      setTimeout(() => setPolicyCopied(false), 2000);
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white inline-flex items-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" /> {policyCopied ? 'Copied ✓' : 'Copy'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowPolicyJsonModal(false)}
                  aria-label="Close"
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <pre className="p-4 text-xs font-mono text-emerald-100 bg-slate-950 overflow-auto select-all leading-relaxed">
              {JSON.stringify(recoveryPolicy, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
