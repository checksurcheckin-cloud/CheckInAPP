import React, { useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { colors, spacing, radius, typography, nativeShadow, fonts } from '@horaires/ui-tokens';
import { ApiError } from '@horaires/api-client';
import { ErrorNotice } from '../components/ErrorNotice';
import { failure, type Failure } from '../lib/errors';
import { useDeviceAuth } from '../services/DeviceAuthService';
import { withPressedFeedback } from '../lib/pressedStyle';

// 1er lancement (ou après rotation du qrSecret) : un manager génère un QR
// d'appairage depuis web-manager (encode { deviceId, qrSecret }) et le
// présente à la caméra de la tablette. Saisie manuelle en secours.
export function DevicePairingScreen() {
  const { pair } = useDeviceAuth();
  const [permission, requestPermission] = useCameraPermissions();
  const [mode, setMode] = useState<'scan' | 'manual'>('scan');
  const [deviceId, setDeviceId] = useState('');
  const [qrSecret, setQrSecret] = useState('');
  const [error, setError] = useState<Failure | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasScanned, setHasScanned] = useState(false);

  const submitPairing = async (id: string, secret: string) => {
    setError(null);
    setIsSubmitting(true);
    try {
      await pair(id.trim(), secret.trim());
    } catch (err) {
      setError(failure(err, 'pairDevice', () => submitPairing(id, secret)));
      setHasScanned(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBarcodeScanned = ({ data }: { data: string }) => {
    if (hasScanned || isSubmitting) return;
    setHasScanned(true);
    try {
      const parsed = JSON.parse(data);
      if (!parsed.deviceId || !parsed.qrSecret) throw new Error('QR invalide');
      void submitPairing(parsed.deviceId, parsed.qrSecret);
    } catch {
      setError(failure(new ApiError('validation', { detail: 'QR non reconnu' }), 'pairDevice'));
      setHasScanned(false);
    }
  };

  return (
    <View style={styles.container}>
    <View style={styles.card}>
      <Text style={styles.title}>Appairage du terminal</Text>
      <Text style={styles.subtitle}>
        Scannez le QR d'appairage généré depuis le panel manager pour ce site.
      </Text>

      {mode === 'scan' ? (
        <View style={styles.cameraWrapper}>
          {!permission?.granted ? (
            <Pressable style={withPressedFeedback(styles.button)} onPress={requestPermission}>
              <Text style={styles.buttonText}>Autoriser la caméra</Text>
            </Pressable>
          ) : (
            <CameraView
              style={styles.camera}
              facing="front"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={handleBarcodeScanned}
            />
          )}
        </View>
      ) : (
        <View style={styles.form}>
          <TextInput
            style={styles.input}
            placeholder="Identifiant de la tablette"
            placeholderTextColor={colors.textSecondary}
            autoCapitalize="none"
            value={deviceId}
            onChangeText={(v) => {
              setDeviceId(v);
              setError(null);
            }}
          />
          <TextInput
            style={styles.input}
            placeholder="Code de liaison"
            placeholderTextColor={colors.textSecondary}
            autoCapitalize="none"
            value={qrSecret}
            onChangeText={(v) => {
              setQrSecret(v);
              setError(null);
            }}
          />
          <Pressable
            style={withPressedFeedback(
              styles.button,
              (isSubmitting || !deviceId || !qrSecret) && styles.buttonDisabled,
            )}
            disabled={isSubmitting || !deviceId || !qrSecret}
            onPress={() => submitPairing(deviceId, qrSecret)}
          >
            {isSubmitting ? (
              <ActivityIndicator color={colors.onPrimary} />
            ) : (
              <Text style={styles.buttonText}>Appairer</Text>
            )}
          </Pressable>
        </View>
      )}

      <ErrorNotice error={error} />

      <Pressable style={withPressedFeedback()} onPress={() => setMode(mode === 'scan' ? 'manual' : 'scan')}>
        <Text style={styles.link}>
          {mode === 'scan' ? 'Saisir les identifiants manuellement' : 'Scanner un QR à la place'}
        </Text>
      </Pressable>
    </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    padding: spacing.xl,
    justifyContent: 'center',
    alignItems: 'center',
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.xl,
    ...nativeShadow.md,
  },
  title: {
    fontSize: typography.sizes.xl,
    fontFamily: fonts.bold,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  subtitle: {
    fontFamily: fonts.medium, fontSize: typography.sizes.md,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: spacing.sm,
    marginBottom: spacing.lg,
  },
  cameraWrapper: {
    height: 320,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.textPrimary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  camera: { flex: 1, width: '100%' },
  form: { gap: spacing.md },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    fontFamily: fonts.medium, fontSize: typography.sizes.md,
    color: colors.textPrimary,
  },
  button: {
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    marginTop: spacing.sm,
    ...nativeShadow.sm,
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: colors.onPrimary, fontFamily: fonts.semibold, fontSize: typography.sizes.md },
  link: { color: colors.primary, textAlign: 'center', marginTop: spacing.lg, fontFamily: fonts.medium, fontSize: typography.sizes.sm },
});
