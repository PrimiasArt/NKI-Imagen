
export interface ImagePromptJson {
  subject: string;
  art_style: string;
  posing: string;
  lighting: string;
  color_palette: string;
  composition: string;
  camera_angle: string;
  texture: string;
  skin_texture: string;
  font: string;
  mood: string;
  additional_details: string;
}

export enum AppMode {
  // Complex Imagen Group
  IMG_TO_JSON = 'IMG_TO_JSON',
  JSON_CONVERTER = 'JSON_CONVERTER',
  JSON_TO_IMG = 'JSON_TO_IMG',
  POSE_VARIANTS = 'POSE_VARIANTS',
  COMPOSE_IMAGE = 'COMPOSE_IMAGE',
  REFERENCE_CREATION = 'REFERENCE_CREATION',
  UPSCALE_IMAGE = 'UPSCALE_IMAGE',
  
  // Scene Director Group
  SCENARIO_EDITOR = 'SCENARIO_EDITOR',
  VEO3_PROMPT_CREATOR = 'VEO3_PROMPT_CREATOR',
  
  // AI Photo Studio (Photoshop 2026 + Canva AI)
  AI_STUDIO = 'AI_STUDIO',
  
  // Others
  GALLERY = 'GALLERY',
  LOGS = 'LOGS',
}

export interface ScriptScene {
  scene_number: number;
  header: string; // e.g. EXT. CYBER CITY - NIGHT
  action: string;
  visual_style: string;
  camera_movement: string;
}

export interface GenerationState {
  isLoading: boolean;
  error: string | null;
  data: string | null; // JSON string or Base64 Image string
}

// Enhanced Metadata for Gallery Inspector
export interface GenerationMetadata {
  promptJson: ImagePromptJson; // The full JSON used
  negativePrompt?: string;     // Optional
  seed?: number;               // Simulated or actual seed
  model: string;               // e.g., 'gemini-3.1-flash-lite-image'
  cfgScale?: number;
  steps?: number;
  sampler?: string;
  aspectRatio: string;
  imageSize?: string;
  upscaledFrom?: string;
  upscaleFeedback?: any;
  biometricAnchorCount?: number;
  biometricMatchScore?: number;
  twoStageFaceLocked?: boolean;
}

export type GalleryItemType = 'JSON_TO_IMG' | 'POSE' | 'COMPOSE' | 'UPSCALE';
export type GalleryFilterType = 'all' | 'JSON_TO_IMG' | 'POSE' | 'COMPOSE' | 'UPSCALE' | 'DRIVE_SYNCED';
export type GalleryTimeRange = 'all' | 'today' | '7days' | '30days';
export type GalleryDensity = 'large' | 'medium' | 'small' | 'list';

export interface GalleryItem {
  id: string;
  src: string;
  type: GalleryItemType;
  createdAt: number;
  description?: string;
  metadata?: GenerationMetadata; // New detailed metadata
  collectionId?: string; // For Folder/Collection organization
  driveFileId?: string;
}

export interface Collection {
  id: string;
  name: string;
  createdAt: number;
  autoSync?: boolean;
}

export interface LogItem {
  id: string;
  timestamp: number;
  logType: 'Image to JSON' | 'Text to JSON' | 'JSON to Image' | 'Pose Variant Image' | 'Compose Image' | 'Refine JSON' | 'Veo3 Prompt' | 'Script Gen' | 'Reference Creation' | 'Export ZIP' | 'Google Drive Export' | 'Upscale Module 4K' | 'Upscale Module 2K';
  details: string;
  outputFileName: string;
  outputImageSrc?: string;
}

export type PromptSourceType = 'ANALYZE_IMAGE' | 'TEXT_TO_JSON' | 'JSON_TO_IMG' | 'POSE' | 'COMPOSE' | 'REFINE' | 'REFERENCE';

export interface PromptHistoryItem {
  id: string;
  timestamp: number;
  source: PromptSourceType;
  promptJson: ImagePromptJson;
  subject: string;
  previewImage?: string;
  rawInputText?: string;
  tags?: string[];
}

export type PresetCategory = 'Character' | 'Art Style' | 'Scene' | 'Custom' | 'General';

export interface PersonalPreset {
  id: string;
  name: string;
  category: PresetCategory;
  description?: string;
  data: Partial<ImagePromptJson>;
  createdAt: number;
}

export type CameraPresetType = 'SONY_A7IV' | 'FUJIFILM_XT4' | 'CANON_R5' | 'LEICA_M11' | 'IPHONE_15_PRO';

export type AntiAiStealthLevel = 'balanced' | 'advanced' | 'ultra_stealth';

export interface AntiAiCamouflageSettings {
  enabled: boolean;
  stealthLevel?: AntiAiStealthLevel; // 'balanced' | 'advanced' | 'ultra_stealth'
  grainIntensity: number; // 0.012 to 0.045
  microResample: boolean; // Elastic Sub-Pixel Phase Disruption
  cameraPreset: CameraPresetType;
  stripMetadata: boolean;
  jpegQuality: number; // e.g. 0.93
  bayerCfaEmulation?: boolean; // Bayer CFA Poisson-Gaussian sensor noise
  chromaticAberration?: boolean; // Radial lens optical dispersion
  dermisTexture?: boolean; // Micro-dermis pores to eliminate smooth AI skin
  synthIdDisruption?: boolean; // Multi-band mid-frequency phase desynchronization
}

// --- v4.4-v5.0 Upgrade Types ---

export interface PromptQualityResult {
  score: number; // 0 - 100
  grade: 'S' | 'A' | 'B' | 'C' | 'D';
  dimensionScores: {
    subject: number;
    lighting: number;
    composition: number;
    camera: number;
    style: number;
    details: number;
  };
  strengths: string[];
  improvements: string[];
  warnings: string[];
  detectedAiTraps: string[];
}

export interface CharacterPersona {
  id: string;
  name: string;
  gender: string;
  ageRange: string;
  faceFeatures: string;
  hairStyle: string;
  signatureOutfit: string;
  colorPalette: string;
  bodyType?: string;
  avatarImage?: string;
  photos?: string[];
  photoIndex?: Record<string, PersonaPhotoMeta>;
  lockMode?: IdentityLockMode;
  seed?: number;
  createdAt: number;
  updatedAt?: number;
  isActive: boolean;
  biometricProfile?: BiometricProfile;
  biometricAnalysisCount?: number;
  biometricConfidence?: number;
  lastBiometricSync?: number;
}

export interface PromptSnapshot {
  id: string;
  name: string;
  timestamp: number;
  promptJson: ImagePromptJson;
  previewImage?: string;
  tags?: string[];
}

export interface CameraTrajectory {
  id: string;
  name: string;
  category: 'dolly' | 'orbit' | 'boom' | 'fpv' | 'pan_tilt' | 'special';
  description: string;
  veoPromptFormula: string;
  icon: string;
  speed: 'slow' | 'medium' | 'fast';
  elevationAngle?: number;
}

export interface StoryboardShot {
  id: string;
  shotNumber: number;
  title: string;
  durationSeconds: number;
  transition: 'cut' | 'dissolve' | 'fade_black' | 'wipe';
  promptJson: ImagePromptJson;
  renderedImage?: string;
  cameraMovement?: string;
  voiceover?: string;
  audioMood?: string;
}

// --- Biometric Core v2.0 & Multi-Identity Types ---

export type BiometricAngleTag =
  | 'front_id'
  | 'three_quarter_left'
  | 'three_quarter_right'
  | 'profile_left'
  | 'profile_right'
  | 'high_low'
  | 'back_turn'
  | 'full_body';

export type BiometricFramingTag = 'close_up' | 'half_body' | 'full_body';

export type IdentityLockMode = 'face_only' | 'face_hair_body' | 'full_continuity';

export type SkinToneLockMode = 'auto_reference' | 'cool_rosy_fair' | 'neutral_ivory' | 'natural_scene';

export interface MeasuredSkinChroma {
  lightness: number; // 0..100 L*
  redGreenA: number; // CIELAB a* (+ = rosy pink, - = green)
  yellowBlueB: number; // CIELAB b* (+ = yellow/warm, - = cool)
  isFairCoolOrRosy: boolean;
  labelVi: string;
  directiveEn: string;
}

export interface PersonaPhotoMeta {
  fingerprint: string;
  angle: BiometricAngleTag;
  framing: BiometricFramingTag;
  /** Normalized [ymin, xmin, ymax, xmax] in 0..1000 scale around head & face */
  faceBox?: [number, number, number, number];
  /** 0..100 score: higher means neutral studio lighting/background and unobstructed face */
  cleanScore?: number;
  /** Pinned by user as a gold-standard Master Biometric Anchor */
  isPinned?: boolean;
  /** Generated by the in-vault Biometric Angle & Pose Studio */
  isSynthetic?: boolean;
  label?: string;
  indexedAt?: number;
}

export interface BiometricAnchorInput {
  base64: string;
  role: 'primary_front_face' | 'angle_matched_face' | 'complementary_face' | 'body_proportion';
  angle: BiometricAngleTag;
  isCroppedFace: boolean;
  description: string;
}

export interface BiometricVerificationResult {
  matchScore: number;
  isSmallFaceWideShot: boolean;
  faceBox?: [number, number, number, number];
  summary: string;
}

export interface BiometricProfile {
  id?: string;
  name?: string;
  gender: 'Female' | 'Male' | 'Non-binary';
  estimatedAge: string;
  ethnicity: string;
  faceShape: string;
  jawline: string;
  eyes: {
    shape: string;
    color: string;
    brows: string;
  };
  nose: string;
  lips: string;
  hair: {
    color: string;
    style: string;
    length: string;
    texture: string;
  };
  distinguishingFeatures: string;
  undertone: string;
  summaryDescriptor: string;
  /** Objective craniofacial proportions (thirds ratio, cheekbone-to-mandible width, chin projection) */
  craniofacialRatios?: string;
  /** Intercanthal distance, canthal tilt angle, eyelid fold geometry */
  eyeCanthalGeometry?: string;
  /** Nasal dorsum height, alar base width ratio, philtrum & lip vermilion ratio */
  nasalLabialGeometry?: string;
  /** Body stature, head-to-body ratio, shoulder/waist build */
  bodyProportions?: string;
  /** Explicit negative drift guards preventing generic beauty-filter morphing */
  identityDriftGuards?: string[];
  analyzedAt: number;
  sampleCount?: number;
  confidenceScore?: number;
  anglesCovered?: string[];
}

export type DualCharacterPairing = 'auto' | 'mf' | 'ff' | 'mm';

export interface DualCharacterConfig {
  pairing: DualCharacterPairing;
  character1Role?: string;
  character2Role?: string;
  antiBleedLock: boolean;
  useReferenceHair: boolean;
}

