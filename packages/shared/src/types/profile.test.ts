import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTOPILOT_MAX_DAILY_CAP,
  DEFAULT_BANNED_PHRASES,
  findBannedPhrases,
  type AuthMeResponse,
  type AuthSessionResponse,
  type AuthSignupPayload,
  type KnowledgeSourceSummary,
  type OnboardingCompletePayload,
  type OnboardingStatusResponse,
  type ProfileUpdatePayload,
  type UserProfile,
  type VoiceCalibrationProfile,
  type VoiceCalibrationUpdate,
  type VoiceFingerprint,
} from '../index.ts';
import type {
  AuthMeResponse as DirectAuthMeResponse,
  UserProfile as DirectUserProfile,
} from './profile.ts';

describe('shared profile and auth contracts', () => {
  it('re-exports profile and auth types cleanly from the package barrel', () => {
    const voice: VoiceCalibrationProfile = {
      platform: 'global',
      toneMarkers: ['direct', 'technical'],
      avgSentenceLength: 12,
      casingStyle: 'standard',
      punctuationHabits: ['em-dash'],
      technicalDensity: 'high',
      bannedPhrases: [...DEFAULT_BANNED_PHRASES, 'synergy'],
      fewShotAnchors: ['Shipped vector indexing with 40% lower p95.'],
      updatedAt: '2026-12-22T10:00:00Z',
    };

    const source: KnowledgeSourceSummary = {
      id: 'src-1',
      sourceType: 'github',
      sourceUrl: 'https://github.com/editorial-dev',
      status: 'ready',
      createdAt: '2026-12-22T10:00:00Z',
    };

    const profile: UserProfile = {
      id: 'user-1',
      email: 'ada@example.com',
      fullName: 'Ada Lovelace',
      headline: 'Systems Engineer',
      company: 'Analytical Labs',
      location: 'London',
      bio: 'Building deterministic AI copilots.',
      githubUrl: 'https://github.com/ada',
      portfolioUrl: 'https://ada.dev',
      networkingGoals: 'Connect with distributed systems engineers',
      targetPersonas: ['ML Infra', 'Founders'],
      onboardingCompleted: true,
      onboardingCompletedAt: '2026-12-22T10:05:00Z',
      autopilotConsentAccepted: true,
      autopilotConsentAt: '2026-12-22T10:05:00Z',
      autopilotDailyCap: Math.min(12, AUTOPILOT_MAX_DAILY_CAP),
      knowledgeSources: [source],
      knowledgeChunkCount: 8,
      voiceFingerprint: voice,
    };

    const directProfile: DirectUserProfile = profile;
    const asVoiceFingerprint: VoiceFingerprint | null = directProfile.voiceFingerprint;

    assert.equal(directProfile.onboardingCompleted, true);
    assert.equal(asVoiceFingerprint?.technicalDensity, 'high');
    assert.equal(directProfile.voiceFingerprint?.platform, 'global');
    assert.deepEqual(
      findBannedPhrases('No synergy or delve here', voice.bannedPhrases),
      ['delve', 'synergy'],
    );
  });

  it('supports partial updates, explicit clearing, and onboarding completion payloads', () => {
    const voicePatch: VoiceCalibrationUpdate = {
      platform: 'x',
      technicalDensity: 'medium',
      bannedPhrases: ['circle back'],
    };

    const patch: ProfileUpdatePayload = {
      headline: '', // explicit clear distinct from omitted/undefined
      targetPersonas: ['AI Infrastructure'],
      autopilotDailyCap: AUTOPILOT_MAX_DAILY_CAP,
      voiceCalibration: voicePatch,
    };

    const complete: OnboardingCompletePayload = {
      fullName: 'Ada Lovelace',
      ...patch,
    };

    assert.equal(patch.headline, '');
    assert.equal(patch.bio, undefined);
    assert.equal(complete.fullName, 'Ada Lovelace');
    assert.equal(complete.autopilotDailyCap, 15);
  });

  it('models signup, session, auth/me, and onboarding status payloads consistently', () => {
    const signup: AuthSignupPayload = {
      email: 'newuser@example.com',
      password: 'strong-password',
      fullName: 'Grace Hopper',
    };

    const session: AuthSessionResponse = {
      accessToken: 'jwt-access',
      refreshToken: 'jwt-refresh',
      user: {
        id: 'user-2',
        email: signup.email,
        fullName: signup.fullName ?? '',
      },
      onboardingCompleted: false,
    };

    const me: DirectAuthMeResponse = {
      userId: session.user!.id,
      email: session.user!.email,
      fullName: session.user!.fullName,
      onboardingCompleted: Boolean(session.onboardingCompleted),
    };
    const barrelMe: AuthMeResponse = me;

    const status: OnboardingStatusResponse = {
      onboardingCompleted: barrelMe.onboardingCompleted,
      onboardingCompletedAt: null,
    };

    assert.equal(session.onboardingCompleted, false);
    assert.equal(barrelMe.userId, 'user-2');
    assert.equal(status.onboardingCompleted, false);
    assert.equal(status.onboardingCompletedAt, null);
  });
});
