import { PlayerOptions } from './player-options';
import { Article } from './article';
export interface InitParams {
    selector: string | HTMLElement;
    options: PlayerOptions;
    fullscreen?: boolean;
    chromecastButton?: boolean;
    qualitySelector?: boolean;
    qualitySelectorLabel?: string;
    defaultSkinClass?: string;
    skipButtons?: {
        forward: number;
        backward: number;
    } | false;
    retryConfig?: RetryConfig;
}
export interface PlayParams {
    articleId: number;
    assetId: number;
    token: string;
    continueFromPreviousPosition: boolean;
    continuePaused?: boolean;
    article?: Article;
    deviceModelContext?: DeviceModelContextEnum;
}
export declare enum DeviceModelContextEnum {
    chromecast_legacy = "chromecast_legacy",
    chromecast_4k = "chromecast_4k",
    lg_legacy = "lg_legacy",
    lg_webos = "lg_webos",
    samsung_tizen = "samsung_tizen",
    tpvision_tva = "tpvision_tva",
    apple_native = "apple_native"
}
export interface RetryConfig {
    maxRetryNum: number;
    retryWindowMs: number;
}
