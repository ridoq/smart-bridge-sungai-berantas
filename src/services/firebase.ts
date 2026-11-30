import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  addDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  BridgeSnapshot,
  IncidentLogEntry,
  OperatorLogEntry,
  ThresholdConfig,
} from '../domain/types';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export function subscribeFirebaseAuth(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

export async function signInFirestoreAdmin(): Promise<User> {
  const provider = new GoogleAuthProvider();
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signOutFirestoreAdmin(): Promise<void> {
  await signOut(auth);
}

export async function syncBridgeSnapshotToFirestore(snapshot: BridgeSnapshot): Promise<void> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) {
    return;
  }

  const statusPath = 'bridge_status/current';
  try {
    await setDoc(doc(db, 'bridge_status', 'current'), {
      bridgeName: `${snapshot.bridgeInfo.name} — ${snapshot.bridgeInfo.segment}`.slice(0, 120),
      status: snapshot.status,
      effectiveSource: snapshot.effectiveSource,
      emergencyActive: snapshot.emergency.active,
      emergencyReason: (snapshot.emergency.reason || '').slice(0, 300),
      emergencyBy: (snapshot.emergency.activatedBy || '').slice(0, 12),
      simulationActive: snapshot.simulation.active,
      simulationPreset: (snapshot.simulation.preset || '').slice(0, 32),
      offlineNodesCount: snapshot.partialOfflineNodes.length,
      maxDeflectionMm: snapshot.summary.maxDeflectionMm,
      maxVibrationG: snapshot.summary.maxVibrationG,
      minNaturalFreqHz: snapshot.summary.minNaturalFreqHz,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, statusPath);
  }

  for (const node of Object.values(snapshot.realNodes)) {
    const nodePath = `latest_readings/${node.deviceId}`;
    try {
      await setDoc(doc(db, 'latest_readings', node.deviceId), {
        deviceId: node.deviceId,
        positionLabel: node.positionLabel.slice(0, 40),
        deflectionMm: node.deflectionMm,
        vibrationG: node.vibrationG,
        naturalFreqHz: node.naturalFreqHz,
        nodeStatus: node.nodeStatus,
        source: node.source,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, nodePath);
    }
  }
}

export async function syncThresholdsToFirestore(thresholds: ThresholdConfig): Promise<void> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) {
    return;
  }
  const path = 'thresholds/default';
  try {
    await setDoc(doc(db, 'thresholds', 'default'), {
      deflectionWarnMm: thresholds.deflectionWarnMm,
      deflectionDangerMm: thresholds.deflectionDangerMm,
      vibrationWarnG: thresholds.vibrationWarnG,
      vibrationDangerG: thresholds.vibrationDangerG,
      baselineFreqHz: thresholds.baselineFreqHz,
      freqDropWarnPct: thresholds.freqDropWarnPct,
      freqDropDangerPct: thresholds.freqDropDangerPct,
      updatedBy: (thresholds.updatedBy || 'OP').slice(0, 12),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function persistOperatorLogToFirestore(entry: OperatorLogEntry): Promise<void> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) {
    return;
  }
  const path = 'operator_logs';
  try {
    await addDoc(collection(db, path), {
      operatorInitials: entry.operatorInitials.slice(0, 12),
      action: entry.action,
      detail: entry.detail.slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function persistIncidentLogToFirestore(entry: IncidentLogEntry): Promise<void> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) {
    return;
  }
  const path = 'incident_logs';
  try {
    await addDoc(collection(db, path), {
      severity: entry.severity,
      deviceId: entry.deviceId.slice(0, 32),
      message: entry.message.slice(0, 300),
      source: entry.source,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
