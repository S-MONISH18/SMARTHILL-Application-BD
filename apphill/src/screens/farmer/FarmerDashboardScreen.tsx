import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ScrollView,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Switch,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import NetInfo from '@react-native-community/netinfo';
import colors from '../../theme/colors';
import spacing from '../../theme/spacing';
import typography from '../../theme/typography';
import AppCard from '../../components/AppCard';
import Badge from '../../components/Badge';
import FarmSummary from '../../components/FarmSummary';
import InputField from '../../components/InputField';
import PrimaryButton from '../../components/PrimaryButton';
import MenuButton from '../../components/MenuButton';
import {
  fetchThingSpeakStatus,
  updateThingSpeakFields,
  LOCK_TIME_SECONDS,
} from '../../services/thingSpeakControlService';
import { fetchLatestSensorReading } from '../../services/thingSpeakService';

// Automatic irrigation thresholds (soil moisture / water level %)
const DRY_THRESHOLD = 35;   // Below 35% => dry => turn ON motor & zone valve
const MOIST_THRESHOLD = 65; // At/above 65% => good moisture => turn OFF motor & zone valve
const AUTO_POLL_INTERVAL_MS = 20000; // Poll every 20s (respects ThingSpeak 15s limit)

const getMoistureMeta = (level: number | null) => {
  if (level === null || Number.isNaN(level)) {
    return { label: 'NO DATA', color: colors.textMuted, bg: colors.surfaceSecondary };
  }
  if (level < DRY_THRESHOLD) {
    return { label: 'DRY', color: colors.danger, bg: colors.softRed };
  }
  if (level >= MOIST_THRESHOLD) {
    return { label: 'GOOD', color: colors.success, bg: colors.primaryLight };
  }
  return { label: 'MODERATE', color: '#B45309', bg: '#FEF3C7' };
};

export default function FarmerDashboardScreen() {
  const navigation = useNavigation<any>();
  const [areaSize, setAreaSize] = React.useState('2.5');
  const [nodeCount, setNodeCount] = useState(0);
  const [nodeInput, setNodeInput] = useState('0');
  const [isOfflineMode, setIsOfflineMode] = useState(false);

  // ThingSpeak device states
  const [motorStatus, setMotorStatus] = useState(false);
  const [fertilizerStatus, setFertilizerStatus] = useState(false);
  const [valve1Status, setValve1Status] = useState(false);
  const [valve2Status, setValve2Status] = useState(false);
  const [loadingDevices, setLoadingDevices] = useState<any>({});
  const [isLocked, setIsLocked] = useState(false);
  const [lockTimer, setLockTimer] = useState(0);

  // Automatic vs Manual irrigation mode
  const [isAutoMode, setIsAutoMode] = useState(false);
  const [moistureLevels, setMoistureLevels] = useState<{ node1: number | null; node2: number | null }>({
    node1: null,
    node2: null,
  });
  const [autoStatusMsg, setAutoStatusMsg] = useState('Manual mode active — you control motor & valves directly.');
  const [autoChecking, setAutoChecking] = useState(false);
  const [autoToggleLoading, setAutoToggleLoading] = useState(false);

  // Refs to keep interval callbacks fresh without recreating timers
  const deviceStatusRef = useRef({
    motor: false,
    fertilizer: false,
    valve1: false,
    valve2: false,
  });
  const isLockedRef = useRef(false);
  const isAutoModeRef = useRef(false);
  const autoBusyRef = useRef(false);

  useEffect(() => {
    deviceStatusRef.current = {
      motor: motorStatus,
      fertilizer: fertilizerStatus,
      valve1: valve1Status,
      valve2: valve2Status,
    };
  }, [motorStatus, fertilizerStatus, valve1Status, valve2Status]);

  useEffect(() => {
    isLockedRef.current = isLocked;
  }, [isLocked]);

  useEffect(() => {
    isAutoModeRef.current = isAutoMode;
  }, [isAutoMode]);

  const motorCount = 2;
  const valveCount = 2;

  const handleUpdateNodes = () => {
    const parsed = parseInt(nodeInput.trim(), 10);
    if (Number.isNaN(parsed) || parsed < 0) {
      Alert.alert('Invalid Number', 'Please enter a valid number of nodes (0 or more).');
      return;
    }
    setNodeCount(parsed);
    setNodeInput(String(parsed));
    Alert.alert('Updated', `Number of nodes updated to ${parsed}.`);
  };

  // Fetch ThingSpeak status on mount
  useEffect(() => {
    loadThingSpeakStatus();
  }, []);

  const loadThingSpeakStatus = async () => {
    try {
      setLoadingDevices({ motor: true, fertilizer: true, valve1: true, valve2: true });
      const status = await fetchThingSpeakStatus();
      setMotorStatus(status.motor);
      setFertilizerStatus(status.fertilizer);
      setValve1Status(status.valve1);
      setValve2Status(status.valve2);
      console.log('✅ ThingSpeak status loaded:', status);
    } catch (err) {
      console.error('❌ Failed to load ThingSpeak status:', err);
      Alert.alert('Error', 'Failed to load device status from ThingSpeak');
    } finally {
      setLoadingDevices({});
    }
  };

  // Lock timer effect
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | undefined;
    if (lockTimer > 0) {
      interval = setInterval(() => {
        setLockTimer((prev) => prev - 1);
      }, 1000);
    } else if (lockTimer === 0 && isLocked) {
      setIsLocked(false);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [lockTimer, isLocked]);

  // Evaluate soil moisture and automatically control motor & valves
  const runAutoControl = useCallback(async (forceCheck = false) => {
    if (autoBusyRef.current && !forceCheck) return;
    autoBusyRef.current = true;
    setAutoChecking(true);

    try {
      const reading = await fetchLatestSensorReading();
      if (!reading.success) {
        setAutoStatusMsg(`Unable to read sensors (${reading.error || 'network error'}). Holding current state.`);
        return;
      }

      const node1Level = Number(reading.node1?.waterLevel ?? 0);
      const node2Level = Number(reading.node2?.waterLevel ?? 0);
      setMoistureLevels({ node1: node1Level, node2: node2Level });

      const current = deviceStatusRef.current;

      // Hysteresis: dry (< 35%) => ON, good moisture (>= 65%) => OFF, in between => hold
      const targetValve1 =
        node1Level < DRY_THRESHOLD
          ? true
          : node1Level >= MOIST_THRESHOLD
            ? false
            : current.valve1;

      const targetValve2 =
        node2Level < DRY_THRESHOLD
          ? true
          : node2Level >= MOIST_THRESHOLD
            ? false
            : current.valve2;

      const targetMotor = targetValve1 || targetValve2;

      const needsUpdate =
        targetMotor !== current.motor ||
        targetValve1 !== current.valve1 ||
        targetValve2 !== current.valve2;

      if (!needsUpdate) {
        if (targetMotor) {
          const activeZones = [targetValve1 ? 'Zone 1' : null, targetValve2 ? 'Zone 2' : null]
            .filter(Boolean)
            .join(' & ');
          setAutoStatusMsg(`Irrigating ${activeZones} — waiting for moisture ≥ ${MOIST_THRESHOLD}%.`);
        } else {
          setAutoStatusMsg(
            `Moisture is OK (Z1: ${node1Level.toFixed(0)}%, Z2: ${node2Level.toFixed(0)}%) — Motor & valves OFF.`
          );
        }
        return;
      }

      if (isLockedRef.current) {
        setAutoStatusMsg('Change needed — waiting for ThingSpeak cooldown before updating.');
        return;
      }

      // Update ThingSpeak preserving fertilizer and auto mode (field1) state
      await updateThingSpeakFields(
        targetMotor ? 1 : 0,
        current.fertilizer ? 1 : 0,
        targetValve1 ? 1 : 0,
        targetValve2 ? 1 : 0,
        isAutoModeRef.current ? 1 : 0
      );

      setMotorStatus(targetMotor);
      setValve1Status(targetValve1);
      setValve2Status(targetValve2);
      setIsLocked(true);
      setLockTimer(LOCK_TIME_SECONDS);

      if (targetMotor) {
        const dryZones = [targetValve1 ? 'Zone 1' : null, targetValve2 ? 'Zone 2' : null]
          .filter(Boolean)
          .join(' & ');
        setAutoStatusMsg(
          `Soil dry detected (${dryZones}) — Motor & valve(s) turned ON automatically.`
        );
      } else {
        setAutoStatusMsg(
          `Good moisture reached (Z1: ${node1Level.toFixed(0)}%, Z2: ${node2Level.toFixed(0)}%) — Motor & valves turned OFF.`
        );
      }
    } catch (err: any) {
      console.error('❌ Auto control error:', err);
      setAutoStatusMsg(`Auto control error: ${err?.message || 'update failed'}`);
    } finally {
      autoBusyRef.current = false;
      setAutoChecking(false);
    }
  }, []);

  // Poll ThingSpeak automatically whenever Auto mode is enabled
  useEffect(() => {
    if (!isAutoMode) {
      return;
    }

    runAutoControl(true);
    const interval = setInterval(() => {
      runAutoControl(false);
    }, AUTO_POLL_INTERVAL_MS);

    return () => clearInterval(interval);
  }, [isAutoMode, runAutoControl]);

  const handleModeToggle = async (nextAuto: boolean) => {
    if (autoToggleLoading) return;

    if (isLocked) {
      Alert.alert('Locked', `Please wait ${lockTimer} seconds before next action`);
      return;
    }

    const current = deviceStatusRef.current;

    try {
      setAutoToggleLoading(true);
      await updateThingSpeakFields(
        current.motor ? 1 : 0,
        current.fertilizer ? 1 : 0,
        current.valve1 ? 1 : 0,
        current.valve2 ? 1 : 0,
        nextAuto ? 1 : 0
      );

      isAutoModeRef.current = nextAuto;
      isLockedRef.current = true;
      setIsLocked(true);
      setLockTimer(LOCK_TIME_SECONDS);
      setIsAutoMode(nextAuto);

      if (nextAuto) {
        setAutoStatusMsg('Automatic mode enabled — checking soil moisture…');
      } else {
        setAutoStatusMsg('Manual mode active — you control motor & valves directly.');
      }
      console.log(`✅ Auto mode (field1) set to ${nextAuto ? 1 : 0}`);
    } catch (err: any) {
      console.error('❌ Failed to update auto mode:', err);
      Alert.alert('Error', `Failed to update auto mode: ${err?.message || 'update failed'}`);
    } finally {
      setAutoToggleLoading(false);
    }
  };

  // Handle explicit device ON/OFF control
  const handleSetDevice = async (
    device: 'motor' | 'fertilizer' | 'valve1' | 'valve2',
    desiredStatus: boolean
  ) => {
    if (isAutoMode && device !== 'fertilizer') {
      Alert.alert(
        'Automatic Mode Active',
        'Switch to Manual Mode to control the motor and valves directly.'
      );
      return;
    }

    if (isLocked) {
      Alert.alert('Locked', `Please wait ${lockTimer} seconds before next action`);
      return;
    }

    const currentStatus = deviceStatusRef.current;
    if (currentStatus[device] === desiredStatus) {
      return;
    }

    const nextStatus = { ...currentStatus, [device]: desiredStatus };

    try {
      setLoadingDevices((prev: any) => ({ ...prev, [device]: true }));
      await updateThingSpeakFields(
        nextStatus.motor ? 1 : 0,
        nextStatus.fertilizer ? 1 : 0,
        nextStatus.valve1 ? 1 : 0,
        nextStatus.valve2 ? 1 : 0,
        isAutoModeRef.current ? 1 : 0
      );

      switch (device) {
        case 'motor':
          setMotorStatus(desiredStatus);
          break;
        case 'fertilizer':
          setFertilizerStatus(desiredStatus);
          break;
        case 'valve1':
          setValve1Status(desiredStatus);
          break;
        case 'valve2':
          setValve2Status(desiredStatus);
          break;
      }

      setIsLocked(true);
      setLockTimer(LOCK_TIME_SECONDS);
      console.log(`✅ ${device} set to ${desiredStatus}`);
    } catch (err: any) {
      console.error(`❌ Failed to control ${device}:`, err);
      Alert.alert('Error', `Failed to control ${device}: ${err.message}`);
    } finally {
      setLoadingDevices((prev: any) => ({ ...prev, [device]: false }));
    }
  };

  // Network detection
  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      console.log('📡 Network State (Farmer):', state);
    });

    return unsubscribe;
  }, []);

  const renderControlButtonContent = (
    isLoading: boolean,
    isCooldownTarget: boolean,
    label: string,
    textStyle: any
  ) => {
    if (isLoading) {
      return <ActivityIndicator color={colors.surface} size="small" />;
    }
    if (isCooldownTarget) {
      return (
        <View style={styles.cooldownButtonContent}>
          <ActivityIndicator color={colors.surface} size="small" />
          <Text style={[typography.buttonSmall, textStyle]}>{lockTimer}s</Text>
        </View>
      );
    }
    return <Text style={[typography.buttonSmall, textStyle]}>{label}</Text>;
  };

  return (
    <SafeAreaView style={styles.safeContainer} edges={['top', 'bottom']}>
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={[typography.h2, styles.brand]}>HillSmart</Text>
            <Text style={[typography.bodySmall, styles.subtitle]}>
              Smart farm monitoring
            </Text>
          </View>
          <MenuButton
            isOfflineMode={isOfflineMode}
            onOfflineModeChange={setIsOfflineMode}
          />
        </View>

        <FarmSummary
          nodeCount={nodeCount}
          motorCount={motorCount}
          valveCount={valveCount}
          areaSize={areaSize}
        />

        {/* 🔥 REGISTER TRACTOR CARD */}
        <TouchableOpacity
          style={styles.registerTractorCard}
          onPress={() => navigation.navigate('Tractors', { screen: 'RegisterTractor' })}
        >
          <Text style={styles.registerTractorIcon}>🚜</Text>
          <View style={styles.registerTractorContent}>
            <Text style={[typography.h4, styles.registerTractorTitle]}>Register Tractor</Text>
            <Text style={[typography.bodySmall, styles.registerTractorText]}>
              List your tractor and earn extra income
            </Text>
          </View>
          <Text style={styles.registerTractorArrow}>→</Text>
        </TouchableOpacity>

        {/* 🌱 CROP PREDICTION CARD */}
        <TouchableOpacity
          style={styles.cropPredictCard}
          onPress={() => navigation.navigate('CropPrediction')}
        >
          <Text style={styles.registerTractorIcon}>🌿</Text>
          <View style={styles.registerTractorContent}>
            <Text style={[typography.h4, styles.cropPredictTitle]}>Crop Prediction</Text>
            <Text style={[typography.bodySmall, styles.registerTractorText]}>
              Enter NPK &amp; climate data to get AI crop advice
            </Text>
          </View>
          <Text style={styles.cropPredictArrow}>→</Text>
        </TouchableOpacity>

        <AppCard style={styles.areaCard}>
          <InputField
            label="Farm Area (acres)"
            placeholder="Enter area size"
            value={areaSize}
            onChangeText={setAreaSize}
            icon={<Text style={styles.inputIcon}>🌾</Text>}
          />
          <PrimaryButton title="Update Area" onPress={() => {}} />
        </AppCard>

        <AppCard style={styles.areaCard}>
          <InputField
            label="Number of Nodes"
            placeholder="Enter number of nodes"
            value={nodeInput}
            onChangeText={setNodeInput}
            keyboardType="number-pad"
            icon={<Text style={styles.inputIcon}>📡</Text>}
          />
          <PrimaryButton title="Update Nodes" onPress={handleUpdateNodes} />
        </AppCard>

        <View style={styles.welcomeBanner}>
          <Text style={[typography.h3, styles.welcomeTitle]}>🌱 Welcome back!</Text>
          <Text style={[typography.body, styles.welcomeText]}>
            Your farm is running smoothly. All sensors are active and motors are ready.
          </Text>
        </View>

        {isLocked && (
          <View style={styles.lockWarning}>
            <Text style={styles.lockWarningText}>⏱️ Please wait {lockTimer}s before next action...</Text>
          </View>
        )}

        <View style={styles.section}>
          <Text style={[typography.h4, styles.sectionTitle]}>Motor &amp; Valve Controls</Text>

          {/* Automatic / Manual Mode Toggle Card */}
          <AppCard style={[styles.modeCard, isAutoMode && styles.modeCardAuto]}>
            <View style={styles.modeCardHeader}>
              <View style={styles.modeCardLeft}>
                <View style={styles.modeTitleRow}>
                  <Text style={[typography.label, styles.modeCardTitle]}>
                    {isAutoMode ? '🤖 Automatic Irrigation' : '🖐️ Manual Control'}
                  </Text>
                  <Badge
                    text={isAutoMode ? 'AUTO' : 'MANUAL'}
                    variant={isAutoMode ? 'success' : 'default'}
                  />
                </View>
                <Text style={[typography.caption, styles.modeCardSub]}>
                  {isAutoMode
                    ? `Dry < ${DRY_THRESHOLD}% → ON  •  Good ≥ ${MOIST_THRESHOLD}% → OFF`
                    : 'Toggle ON to let soil moisture control motor & valves'}
                </Text>
              </View>
              <Switch
                value={isAutoMode}
                onValueChange={handleModeToggle}
                disabled={autoToggleLoading}
                trackColor={{ false: colors.border, true: colors.primaryLight }}
                thumbColor={isAutoMode ? colors.primary : '#f4f3f4'}
              />
            </View>

            {/* Live moisture status for both zones */}
            <View style={styles.moistureRow}>
              {[
                { label: 'Node 1 (Valve 1)', value: moistureLevels.node1 },
                { label: 'Node 2 (Valve 2)', value: moistureLevels.node2 },
              ].map((zone) => {
                const meta = getMoistureMeta(zone.value);
                const pct = zone.value !== null ? Math.max(0, Math.min(100, zone.value)) : 0;
                return (
                  <View key={zone.label} style={styles.moistureBox}>
                    <View style={styles.moistureBoxTop}>
                      <Text style={styles.moistureLabel}>{zone.label}</Text>
                      <View style={[styles.moisturePill, { backgroundColor: meta.bg }]}>
                        <Text style={[styles.moisturePillText, { color: meta.color }]}>
                          {meta.label}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.moistureValue, { color: meta.color }]}>
                      {zone.value !== null ? `${zone.value.toFixed(0)}%` : '--%'}
                    </Text>
                    <View style={styles.moistureBarTrack}>
                      <View
                        style={[
                          styles.moistureBarFill,
                          { width: `${pct}%`, backgroundColor: meta.color },
                        ]}
                      />
                    </View>
                  </View>
                );
              })}
            </View>

            <View style={styles.autoStatusRow}>
              <Text style={styles.autoStatusText} numberOfLines={2}>
                {autoStatusMsg}
              </Text>
              <TouchableOpacity
                style={styles.checkNowBtn}
                onPress={() => runAutoControl(true)}
                disabled={autoChecking}
              >
                {autoChecking ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Text style={styles.checkNowText}>↻ Check</Text>
                )}
              </TouchableOpacity>
            </View>
          </AppCard>

          {/* Motor */}
          <AppCard style={styles.controlCard}>
            <View style={styles.controlHeader}>
              <View style={styles.controlHeaderLeft}>
                <Text style={[typography.label, styles.controlTitle]}>
                  🔌 Motor Pump
                </Text>
                <Text style={[typography.caption, styles.controlStatus]}>
                  {isAutoMode
                    ? `Managed by Auto Mode • ${motorStatus ? 'Running' : 'Standby'}`
                    : motorStatus
                      ? 'Currently running'
                      : 'Standby mode'}
                </Text>
              </View>
              <Badge text={motorStatus ? 'ON' : 'OFF'} variant={motorStatus ? 'success' : 'default'} />
            </View>
            <View style={styles.controlButtons}>
              <TouchableOpacity
                style={[
                  styles.controlButtonOn,
                  motorStatus && styles.controlButtonActive,
                  isAutoMode && styles.controlButtonDisabled,
                ]}
                onPress={() => handleSetDevice('motor', true)}
                disabled={loadingDevices.motor || isLocked || isAutoMode}
              >
                {renderControlButtonContent(
                  !!loadingDevices.motor,
                  isLocked && !isAutoMode && !motorStatus,
                  'Turn ON',
                  styles.controlButtonTextOn
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.controlButtonOff,
                  !motorStatus && styles.controlButtonActive,
                  isAutoMode && styles.controlButtonDisabled,
                ]}
                onPress={() => handleSetDevice('motor', false)}
                disabled={loadingDevices.motor || isLocked || isAutoMode}
              >
                {renderControlButtonContent(
                  !!loadingDevices.motor,
                  isLocked && !isAutoMode && motorStatus,
                  'Turn OFF',
                  styles.controlButtonTextOff
                )}
              </TouchableOpacity>
            </View>
          </AppCard>

          {/* Fertilizer */}
          <AppCard style={styles.controlCard}>
            <View style={styles.controlHeader}>
              <View style={styles.controlHeaderLeft}>
                <Text style={[typography.label, styles.controlTitle]}>
                  💧 Fertilizer Dispenser
                </Text>
                <Text style={[typography.caption, styles.controlStatus]}>
                  {fertilizerStatus ? 'Currently running' : 'Ready to activate'}
                </Text>
              </View>
              <Badge text={fertilizerStatus ? 'ON' : 'OFF'} variant={fertilizerStatus ? 'success' : 'default'} />
            </View>
            <View style={styles.controlButtons}>
              <TouchableOpacity
                style={[styles.controlButtonOn, fertilizerStatus && styles.controlButtonActive]}
                onPress={() => handleSetDevice('fertilizer', true)}
                disabled={loadingDevices.fertilizer || isLocked}
              >
                {renderControlButtonContent(
                  !!loadingDevices.fertilizer,
                  isLocked && !fertilizerStatus,
                  'Turn ON',
                  styles.controlButtonTextOn
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.controlButtonOff, !fertilizerStatus && styles.controlButtonActive]}
                onPress={() => handleSetDevice('fertilizer', false)}
                disabled={loadingDevices.fertilizer || isLocked}
              >
                {renderControlButtonContent(
                  !!loadingDevices.fertilizer,
                  isLocked && fertilizerStatus,
                  'Turn OFF',
                  styles.controlButtonTextOff
                )}
              </TouchableOpacity>
            </View>
          </AppCard>

          {/* Valve 1 */}
          <AppCard style={styles.controlCard}>
            <View style={styles.controlHeader}>
              <View style={styles.controlHeaderLeft}>
                <Text style={[typography.label, styles.controlTitle]}>
                  🚰 Valve 1
                </Text>
                <Text style={[typography.caption, styles.controlStatus]}>
                  {isAutoMode
                    ? `Managed by Auto Mode • ${valve1Status ? 'Open' : 'Closed'}`
                    : valve1Status
                      ? 'Currently open'
                      : 'Closed'}
                </Text>
              </View>
              <Badge text={valve1Status ? 'ON' : 'OFF'} variant={valve1Status ? 'success' : 'default'} />
            </View>
            <View style={styles.controlButtons}>
              <TouchableOpacity
                style={[
                  styles.controlButtonOn,
                  valve1Status && styles.controlButtonActive,
                  isAutoMode && styles.controlButtonDisabled,
                ]}
                onPress={() => handleSetDevice('valve1', true)}
                disabled={loadingDevices.valve1 || isLocked || isAutoMode}
              >
                {renderControlButtonContent(
                  !!loadingDevices.valve1,
                  isLocked && !isAutoMode && !valve1Status,
                  'Turn ON',
                  styles.controlButtonTextOn
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.controlButtonOff,
                  !valve1Status && styles.controlButtonActive,
                  isAutoMode && styles.controlButtonDisabled,
                ]}
                onPress={() => handleSetDevice('valve1', false)}
                disabled={loadingDevices.valve1 || isLocked || isAutoMode}
              >
                {renderControlButtonContent(
                  !!loadingDevices.valve1,
                  isLocked && !isAutoMode && valve1Status,
                  'Turn OFF',
                  styles.controlButtonTextOff
                )}
              </TouchableOpacity>
            </View>
          </AppCard>

          {/* Valve 2 */}
          <AppCard style={styles.controlCard}>
            <View style={styles.controlHeader}>
              <View style={styles.controlHeaderLeft}>
                <Text style={[typography.label, styles.controlTitle]}>
                  🚰 Valve 2
                </Text>
                <Text style={[typography.caption, styles.controlStatus]}>
                  {isAutoMode
                    ? `Managed by Auto Mode • ${valve2Status ? 'Open' : 'Closed'}`
                    : valve2Status
                      ? 'Currently open'
                      : 'Closed'}
                </Text>
              </View>
              <Badge text={valve2Status ? 'ON' : 'OFF'} variant={valve2Status ? 'success' : 'default'} />
            </View>
            <View style={styles.controlButtons}>
              <TouchableOpacity
                style={[
                  styles.controlButtonOn,
                  valve2Status && styles.controlButtonActive,
                  isAutoMode && styles.controlButtonDisabled,
                ]}
                onPress={() => handleSetDevice('valve2', true)}
                disabled={loadingDevices.valve2 || isLocked || isAutoMode}
              >
                {renderControlButtonContent(
                  !!loadingDevices.valve2,
                  isLocked && !isAutoMode && !valve2Status,
                  'Turn ON',
                  styles.controlButtonTextOn
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.controlButtonOff,
                  !valve2Status && styles.controlButtonActive,
                  isAutoMode && styles.controlButtonDisabled,
                ]}
                onPress={() => handleSetDevice('valve2', false)}
                disabled={loadingDevices.valve2 || isLocked || isAutoMode}
              >
                {renderControlButtonContent(
                  !!loadingDevices.valve2,
                  isLocked && !isAutoMode && valve2Status,
                  'Turn OFF',
                  styles.controlButtonTextOff
                )}
              </TouchableOpacity>
            </View>
          </AppCard>
        </View>

        <View style={styles.section}>
          <Text style={[typography.h4, styles.sectionTitle]}>Farm Insights</Text>
          <AppCard style={styles.insightsCard}>
            <View style={styles.insightItem}>
              <Text style={styles.insightIcon}>📊</Text>
              <View style={styles.insightContent}>
                <Text style={[typography.label, styles.insightTitle]}>
                  Optimal Conditions
                </Text>
                <Text style={[typography.bodySmall, styles.insightText]}>
                  Soil pH and moisture levels are ideal for crop growth
                </Text>
              </View>
            </View>
          </AppCard>
        </View>

        <View style={styles.footer}>
          <Text style={[typography.caption, styles.lastUpdated]}>
            Last updated: 2 minutes ago
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: colors.background,
  },
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: 120,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.xl,
    gap: spacing.md,
  },
  headerLeft: {
    flex: 1,
    paddingRight: spacing.xs,
  },
  brand: {
    color: colors.primary,
    marginBottom: spacing.xs / 2,
    fontSize: 24,
    fontWeight: '700',
  },
  subtitle: {
    color: colors.textSecondary,
    fontSize: 12,
  },
  headerBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    minWidth: 130,
    maxWidth: 170,
    justifyContent: 'space-between',
    padding: spacing.sm,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 5,
    elevation: 4,
  },
  headerContent: {
    flex: 1,
  },
  modeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: spacing.xs,
  },
  modeSection: {
    marginBottom: spacing.xs,
  },
  modeLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 2,
  },
  modeDetails: {
    fontSize: 10,
    color: colors.textSecondary,
  },
  toggleSection: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  toggleText: {
    fontSize: 10,
    fontWeight: '500',
    color: '#374151',
  },
  welcomeBanner: {
    backgroundColor: colors.primary,
    borderRadius: 20,
    padding: spacing.xl,
    marginBottom: spacing.xl,
  },
  welcomeTitle: {
    color: colors.surface,
    marginBottom: spacing.sm,
  },
  welcomeText: {
    color: colors.surface,
    opacity: 0.9,
  },
  areaCard: {
    marginBottom: spacing.xl,
  },
  inputIcon: {
    fontSize: 18,
  },
  registerTractorCard: {
    backgroundColor: colors.primary + '15',
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.primary,
    padding: spacing.lg,
    marginBottom: spacing.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  registerTractorIcon: {
    fontSize: 32,
    marginRight: spacing.md,
  },
  registerTractorContent: {
    flex: 1,
  },
  registerTractorTitle: {
    color: colors.primary,
    marginBottom: spacing.xs,
  },
  registerTractorText: {
    color: colors.textSecondary,
  },
  registerTractorArrow: {
    fontSize: 20,
    color: colors.primary,
  },
  cropPredictCard: {
    backgroundColor: '#052e16' + '15',
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#16a34a',
    padding: spacing.lg,
    marginBottom: spacing.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cropPredictTitle: {
    color: '#16a34a',
    marginBottom: spacing.xs,
  },
  cropPredictArrow: {
    fontSize: 20,
    color: '#16a34a',
  },
  section: {
    marginBottom: spacing.xxl,
  },
  sectionTitle: {
    marginBottom: spacing.lg,
    color: colors.text,
  },
  sensorCard: {
    marginBottom: spacing.lg,
  },
  nodeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  nodeTitle: {
    color: colors.primary,
  },
  sensorGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  sensorIcon: {
    fontSize: 20,
  },
  controlCard: {
    marginBottom: spacing.lg,
  },
  controlHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.lg,
  },
  controlTitle: {
    marginBottom: spacing.xs / 2,
  },
  controlStatus: {
    color: colors.textSecondary,
  },
  controlHeaderLeft: {
    flex: 1,
  },
  controlButtons: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  controlButtonOn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
    opacity: 0.6,
  },
  controlButtonActive: {
    opacity: 1,
  },
  controlButtonDisabled: {
    opacity: 0.35,
  },
  modeCard: {
    marginBottom: spacing.lg,
    borderWidth: 1.5,
    borderColor: colors.borderLight,
  },
  modeCardAuto: {
    borderColor: colors.primary,
    backgroundColor: '#F0FDF4',
  },
  modeCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  modeCardLeft: {
    flex: 1,
    paddingRight: spacing.sm,
  },
  modeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: 4,
  },
  modeCardTitle: {
    color: colors.text,
    fontWeight: '700',
  },
  modeCardSub: {
    color: colors.textSecondary,
  },
  moistureRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  moistureBox: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  moistureBoxTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  moistureLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
    flexShrink: 1,
  },
  moisturePill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    marginLeft: 4,
  },
  moisturePillText: {
    fontSize: 9,
    fontWeight: '700',
  },
  moistureValue: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 6,
  },
  moistureBarTrack: {
    height: 6,
    borderRadius: 999,
    backgroundColor: colors.borderLight,
    overflow: 'hidden',
  },
  moistureBarFill: {
    height: 6,
    borderRadius: 999,
  },
  autoStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  autoStatusText: {
    flex: 1,
    fontSize: 12,
    color: colors.textSecondary,
  },
  checkNowBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.primaryLight,
    minWidth: 68,
    alignItems: 'center',
  },
  checkNowText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  controlButtonOff: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.danger,
    justifyContent: 'center',
    alignItems: 'center',
    opacity: 0.6,
  },
  controlButtonTextOn: {
    color: colors.surface,
  },
  controlButtonTextOff: {
    color: colors.surface,
  },
  cooldownButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  lockWarning: {
    backgroundColor: '#FEF08A',
    borderRadius: 12,
    padding: spacing.md,
    marginBottom: spacing.lg,
    alignItems: 'center',
    borderLeftWidth: 4,
    borderLeftColor: '#F59E0B',
  },
  lockWarningText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#92400E',
  },
  insightsCard: {
    padding: spacing.lg,
  },
  insightItem: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  insightIcon: {
    fontSize: 24,
    marginRight: spacing.md,
  },
  insightContent: {
    flex: 1,
  },
  insightTitle: {
    marginBottom: spacing.xs / 2,
  },
  insightText: {
    color: colors.textSecondary,
  },
  footer: {
    alignItems: 'center',
    paddingTop: spacing.lg,
  },
  lastUpdated: {
    color: colors.textMuted,
  },
});