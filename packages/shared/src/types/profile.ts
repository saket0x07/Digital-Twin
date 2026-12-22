import type { VoiceFingerprint } from './agent.ts';

export interface KnowledgeSourceSummary {
  id: string;
  sourceType: 'resume_pdf' | 'resume_docx' | 'github' | 'portfolio' | string;
  sourceUrl: string | null;
  status: 'pending' | 'ready' | 'failed' | string;
  createdAt: string;
}

export interface VoiceCalibrationProfile extends VoiceFingerprint {
  platform: 'global' | 'x' | 'linkedin';
  updatedAt: string | null;
}

export interface VoiceCalibrationUpdate {
  platform?: 'global' | 'x' | 'linkedin';
  toneMarkers?: string[];
  avgSentenceLength?: number;
  casingStyle?: string;
  punctuationHabits?: string[];
  technicalDensity?: 'low' | 'medium' | 'high';
  bannedPhrases?: string[];
  fewShotAnchors?: string[];
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  headline: string;
  company: string;
  location: string;
  bio: string;
  githubUrl: string;
  portfolioUrl: string;
  networkingGoals: string;
  targetPersonas: string[];
  onboardingCompleted: boolean;
  onboardingCompletedAt: string | null;
  autopilotConsentAccepted: boolean;
  autopilotConsentAt: string | null;
  autopilotDailyCap: number;
  knowledgeSources: KnowledgeSourceSummary[];
  knowledgeChunkCount: number;
  voiceFingerprint: VoiceCalibrationProfile | null;
}

export interface ProfileUpdatePayload {
  fullName?: string;
  headline?: string;
  company?: string;
  location?: string;
  bio?: string;
  githubUrl?: string;
  portfolioUrl?: string;
  networkingGoals?: string;
  targetPersonas?: string[];
  autopilotConsentAccepted?: boolean;
  autopilotDailyCap?: number;
  voiceCalibration?: VoiceCalibrationUpdate;
}

export interface OnboardingCompletePayload {
  fullName: string;
  headline?: string;
  company?: string;
  location?: string;
  bio?: string;
  githubUrl?: string;
  portfolioUrl?: string;
  networkingGoals?: string;
  targetPersonas?: string[];
  autopilotConsentAccepted?: boolean;
  autopilotDailyCap?: number;
  voiceCalibration?: VoiceCalibrationUpdate;
}

export interface OnboardingStatusResponse {
  onboardingCompleted: boolean;
  onboardingCompletedAt: string | null;
}

export interface AuthSignupPayload {
  email: string;
  password: string;
  fullName?: string;
}

export interface AuthUserSummary {
  id: string;
  email: string;
  fullName: string;
}

export interface AuthSessionResponse {
  accessToken: string;
  refreshToken: string;
  user?: AuthUserSummary;
  onboardingCompleted?: boolean;
}

export interface AuthMeResponse {
  userId: string;
  email: string;
  fullName: string;
  onboardingCompleted: boolean;
}
