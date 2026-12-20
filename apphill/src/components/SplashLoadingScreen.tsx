import React, { useEffect, useRef } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  Animated,
  Easing,
  StatusBar,
} from 'react-native';

const LOGO = require('../assets/roundsmart.png');
const SPLASH_DURATION_MS = 2300;

interface SplashLoadingScreenProps {
  onFinish: () => void;
}

export default function SplashLoadingScreen({ onFinish }: SplashLoadingScreenProps) {
  const containerOpacity = useRef(new Animated.Value(1)).current;
  const logoScale = useRef(new Animated.Value(0.72)).current;
  const logoOpacity = useRef(new Animated.Value(0)).current;
  const taglineOpacity = useRef(new Animated.Value(0)).current;
  const taglineTranslateY = useRef(new Animated.Value(14)).current;
  const progressAnim = useRef(new Animated.Value(0)).current;
  const ring1Scale = useRef(new Animated.Value(0.85)).current;
  const ring1Opacity = useRef(new Animated.Value(0.6)).current;
  const ring2Scale = useRef(new Animated.Value(0.85)).current;
  const ring2Opacity = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    // Pulsing green halo rings
    const pulseRing = (scaleVal: Animated.Value, opacityVal: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.parallel([
            Animated.timing(scaleVal, {
              toValue: 1.55,
              duration: 1500,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.timing(opacityVal, {
              toValue: 0,
              duration: 1500,
              easing: Easing.out(Easing.quad),
              useNativeDriver: true,
            }),
          ]),
          Animated.parallel([
            Animated.timing(scaleVal, { toValue: 0.85, duration: 0, useNativeDriver: true }),
            Animated.timing(opacityVal, { toValue: 0.55, duration: 0, useNativeDriver: true }),
          ]),
        ])
      );

    const ring1Loop = pulseRing(ring1Scale, ring1Opacity, 0);
    const ring2Loop = pulseRing(ring2Scale, ring2Opacity, 550);
    ring1Loop.start();
    ring2Loop.start();

    // Logo entrance + tagline reveal
    Animated.parallel([
      Animated.spring(logoScale, {
        toValue: 1,
        friction: 5,
        tension: 60,
        useNativeDriver: true,
      }),
      Animated.timing(logoOpacity, {
        toValue: 1,
        duration: 500,
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.delay(280),
        Animated.parallel([
          Animated.timing(taglineOpacity, {
            toValue: 1,
            duration: 550,
            useNativeDriver: true,
          }),
          Animated.timing(taglineTranslateY, {
            toValue: 0,
            duration: 550,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]),
      ]),
    ]).start();

    // Progress bar sweep
    Animated.timing(progressAnim, {
      toValue: 1,
      duration: SPLASH_DURATION_MS - 300,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: true,
    }).start();

    // Smooth fade out into the app
    const finishTimer = setTimeout(() => {
      Animated.parallel([
        Animated.timing(containerOpacity, {
          toValue: 0,
          duration: 380,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(logoScale, {
          toValue: 1.08,
          duration: 380,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) {
          ring1Loop.stop();
          ring2Loop.stop();
          onFinish();
        }
      });
    }, SPLASH_DURATION_MS);

    return () => {
      clearTimeout(finishTimer);
      ring1Loop.stop();
      ring2Loop.stop();
    };
  }, [
    containerOpacity,
    logoOpacity,
    logoScale,
    onFinish,
    progressAnim,
    ring1Opacity,
    ring1Scale,
    ring2Opacity,
    ring2Scale,
    taglineOpacity,
    taglineTranslateY,
  ]);

  return (
    <Animated.View style={[styles.overlay, { opacity: containerOpacity }]}>
      <StatusBar barStyle="light-content" backgroundColor="#0A0A0A" />

      {/* Center logo with pulsing green halo rings */}
      <View style={styles.logoStage}>
        <Animated.View
          style={[
            styles.pulseRing,
            {
              opacity: ring1Opacity,
              transform: [{ scale: ring1Scale }],
            },
          ]}
        />
        <Animated.View
          style={[
            styles.pulseRing,
            styles.pulseRingSecondary,
            {
              opacity: ring2Opacity,
              transform: [{ scale: ring2Scale }],
            },
          ]}
        />
        <Animated.View
          style={[
            styles.logoCard,
            {
              opacity: logoOpacity,
              transform: [{ scale: logoScale }],
            },
          ]}
        >
          <Image source={LOGO} style={styles.logoImage} resizeMode="contain" />
        </Animated.View>
      </View>

      {/* Tagline & Progress Bar */}
      <Animated.View
        style={[
          styles.bottomBlock,
          {
            opacity: taglineOpacity,
            transform: [{ translateY: taglineTranslateY }],
          },
        ]}
      >
        <Text style={styles.tagline}>Smart Farming • IoT Automation</Text>
        <View style={styles.progressTrack}>
          <Animated.View
            style={[
              styles.progressFill,
              {
                transform: [
                  {
                    translateX: progressAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-110, 0],
                    }),
                  },
                  { scaleX: progressAnim },
                ],
              },
            ]}
          />
        </View>
        <Text style={styles.loadingLabel}>Loading farm systems…</Text>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#0A0A0A',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 999,
    elevation: 999,
  },
  logoStage: {
    width: 240,
    height: 240,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseRing: {
    position: 'absolute',
    width: 190,
    height: 190,
    borderRadius: 95,
    borderWidth: 2,
    borderColor: '#22C55E',
  },
  pulseRingSecondary: {
    borderColor: '#0B8F4D',
  },
  logoCard: {
    width: 176,
    height: 176,
    borderRadius: 36,
    overflow: 'hidden',
    backgroundColor: '#0A0A0A',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#22C55E',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.45,
    shadowRadius: 24,
    elevation: 16,
  },
  logoImage: {
    width: 168,
    height: 168,
  },
  bottomBlock: {
    marginTop: 28,
    alignItems: 'center',
  },
  tagline: {
    color: '#D1FAE5',
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: 0.6,
    marginBottom: 20,
  },
  progressTrack: {
    width: 220,
    height: 4,
    borderRadius: 999,
    backgroundColor: '#1F2937',
    overflow: 'hidden',
  },
  progressFill: {
    width: 220,
    height: 4,
    borderRadius: 999,
    backgroundColor: '#22C55E',
  },
  loadingLabel: {
    marginTop: 12,
    color: '#9CA3AF',
    fontSize: 12,
    letterSpacing: 0.4,
  },
});
