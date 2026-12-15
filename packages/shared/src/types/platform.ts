export type PlatformId = 'x' | 'linkedin';

export interface DmTurn {
  sender: 'self' | 'other';
  authorName: string;
  text: string;
  timestamp?: string;
}

export interface ExtractedMedia {
  type: 'image' | 'video_poster' | 'svg_chart';
  url?: string;
  altText?: string;
}

export interface NormalizedSocialItem {
  id: string;
  platform: PlatformId;
  url: string;
  author: string;
  authorHandle?: string;
  authorBio?: string;
  text: string;
  isDM: boolean;
  dmHistory?: DmTurn[];
  threadContext?: string[];
  media: ExtractedMedia[];
  engagement?: {
    likes?: number;
    replies?: number;
    reposts?: number;
  };
  capturedAt: string;
}

export interface PlatformAdapter {
  readonly platform: PlatformId;
  matchesHost(hostname: string): boolean;
  observeViewport(onItems: (items: NormalizedSocialItem[]) => void): () => void;
  injectReply(
    itemId: string,
    text: string,
    simulateTyping?: boolean,
    submit?: boolean,
  ): Promise<boolean>;
  openReplyBox?(itemId: string): Promise<boolean>;
  scanNow?(): NormalizedSocialItem[];
}
