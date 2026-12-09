import {MimeTypeDash, MimeTypeHls, MimeTypeMp4, PlayConfig, PlayEntitlement} from '../models/play-config';
import {supportsHLS, supportsNativeHLS} from '../utils/platform';
import {PlayerLoggerService} from '../logging/player-logger-service';
import {PlayerDeviceTypes} from '../models/player';
import {getEmeOptionsFromEntitlement} from '../utils/eme';
import {DeviceModelContextEnum, InitParams, PlayParams, RetryConfig} from '../models/play-params';
import {createHotKeysFunction} from './hotkeys';
import {getISO6391Locale} from '../utils/locale';
import {createSkipIntroPlugin} from './plugins/skip-intro';
import {createAudioTrackPlugin} from './plugins/audio-track-button';
import {createChromecastButtonPlugin} from './plugins/chromecast-button';
import {createCustomOverlaykPlugin} from './plugins/custom-overlay';
import {createOverlayPlugin} from './plugins/overlay';
import {createPlaybackRatePlugin} from './plugins/playback-rate-button';
import {createQualitySelectorPlugin} from './plugins/quality-selector-button';
import {createSubtitlesButtonPlugin} from './plugins/subtitles-button';
import {ApiService} from '../api/api-service';
import {createChromecastTechPlugin} from './plugins/chromecast-tech';
import {ChromecastSender} from '../chromecast/chromecast-sender';
import {ChromecastConnectionInfo, ChromecastPlayInfo} from '../models/cast-info';

const DEFAULT_QUALITY_SELECTOR_LABEL = 'Quality';

export class VideoPlayer {
    private player: any = null;
    private apiService: ApiService = null;
    private castSender: ChromecastSender = null;
    private playerLoggerService: PlayerLoggerService;
    private localPlayConfig: PlayConfig; // this contains the play config for a local playout, with CC it's a remote playout, and null.
    private firstPlayingEvent: boolean;
    private currentTextTrack: string;
    private currentAudioTrack: string;
    private metadataLoaded: boolean;
    private currentTime: number;
    private initParams: InitParams;
    private stopped = false; // to make sure that if stop() was called, no async playout methods can continue play
    private continueTimeout: any = null; // a timeout before continuing a play session when switching to or from chromecast
    private lastErrorTime = 0;
    private retryCounter = 0;
    private emeVideoElement: HTMLVideoElement = null; // the tech video element that has the eme 'encrypted' listeners
    private legacyFairplayElements = new WeakSet<HTMLVideoElement>(); // the tech video elements that have the 'webkitneedkey' listener

    constructor(
        private videojsInstance: any,
        baseUrl: string = null,
        projectId: number = 0,
        chromecastReceiverAppId: string = null
    ) {
        if (baseUrl && typeof baseUrl === 'string' && projectId > 0) {
            this.apiService = new ApiService(baseUrl.replace(/\/*$/, ''), projectId);
        }
        this.playerLoggerService = new PlayerLoggerService(baseUrl, projectId);

        createAudioTrackPlugin(videojsInstance);
        createChromecastButtonPlugin(videojsInstance);
        createCustomOverlaykPlugin(videojsInstance);
        createOverlayPlugin(videojsInstance);
        createPlaybackRatePlugin(videojsInstance);
        createQualitySelectorPlugin(videojsInstance);
        createSkipIntroPlugin(videojsInstance);
        createSubtitlesButtonPlugin(videojsInstance);

        // if HLS is supported, it's either Safari or iOS, which do not support Chromecast
        if (chromecastReceiverAppId && !supportsHLS(videojsInstance)) {
            this.castSender = new ChromecastSender(chromecastReceiverAppId);
            createChromecastTechPlugin(videojsInstance, this.castSender);
        }
    }

    init(initParams: InitParams) {
        this.destroy();

        this.stopped = false;
        this.localPlayConfig = null;
        this.initParams = initParams;
        const videoContainer = initParams.selector instanceof Element ? initParams.selector : document.querySelector(initParams.selector);

        if (!videoContainer) {
            throw Error('Invalid selector or element for player');
        }

        this.playerLoggerService.init();

        const videoElement = document.createElement('video');
        videoElement.setAttribute(
            'class',
            ['video-js', initParams.defaultSkinClass ? initParams.defaultSkinClass : 'vjs-default-skin'].join(' ')
        );
        videoElement.setAttribute('tabIndex', '0');
        videoElement.setAttribute('width', '100%');
        videoElement.setAttribute('height', '100%');
        // this will hide the internal video element chromecast button. We want to keep Airplay, so only if native HLS is not supported
        videoElement.disableRemotePlayback = !supportsNativeHLS(this.videojsInstance);

        videoContainer.appendChild(videoElement);

        const techOrder = this.castSender ? ['chromecast', 'html5'] : ['html5']; // chromecast first, to make it the `active tech`.

        const playOptions = {
            fluid: false,
            fill: true,
            responsive: true,
            techOrder,
            languages: {
                en: {
                    // This is error 3. This can break in case of a videojs update that changes this text. But this is the way to override inside the player.
                    'The media playback was aborted due to a corruption problem or because the media used features your browser did not support.':
                        'The media playback was aborted due to a suspected network problem. Please close the player and try again.',
                },
            },
            controls: true,
            controlBar: {
                pictureInPictureToggle: false,
                skipButtons: initParams.skipButtons || false,
                currentTimeDisplay: true,
                durationDisplay: true,
                timeDivider: false,
                volumePanel: {
                    inline: false,
                },
                chromecastButton: !!initParams.chromecastButton,
                // order of elements:
                children: [
                    'skipBackward',
                    'playToggle',
                    'skipForward',
                    'currentTimeDisplay',
                    'progressControl',
                    'durationDisplay',
                    {name: 'spacer'},
                    'customPlaybackRateMenuButton',
                    ...(initParams.qualitySelector
                        ? [{name: 'customQualitySelectorButton', title: initParams.qualitySelectorLabel || DEFAULT_QUALITY_SELECTOR_LABEL}]
                        : []),
                    'customSubtitlesButton',
                    'customAudioTrackButton',
                    'volumePanel',
                    'chromecastButton',
                    'fullscreenToggle',
                ],
            },
            userActions: {
                hotkeys: createHotKeysFunction(this.videojsInstance, {backward: -30, forward: 30}),
            },
            html5: {
                vhs: {
                    // do to use videojs-http-streaming if it's natively supported
                    overrideNative: !supportsNativeHLS(this.videojsInstance),
                    cacheEncryptionKeys: true,
                },
            },
            ...initParams.options,
        };

        this.player = this.videojsInstance(videoElement, playOptions);
        if (initParams.qualitySelector && typeof this.player.qualityLevels === 'function') {
            this.player.qualityLevels();
        }
        this.player.eme();
        this.player.eme.initLegacyFairplay();
        const initialTechElement = this.player.tech(true).el();
        if (initialTechElement instanceof HTMLVideoElement) {
            this.legacyFairplayElements.add(initialTechElement);
        }
        this.bindEmeToVideoTech();

        this.bindEvents();
    }

    // when chromecast is connected, set the src with playParams so the chromecast-tech will pick it up
    // otherwise fetch the play config and set the src with it
    playByParams(playParams: PlayParams): Promise<void> {
        this.stopped = false;
        if (this.castSender && this.castSender.isConnected()) {
            this.localPlayConfig = null;
            this.player.src({src: 'chromecast', type: 'application/vnd.chromecast', playParams});
            return Promise.resolve();
        } else {
            if (this.apiService) {
                this.player.addClass('vjs-waiting');
                this.apiService.setToken(playParams.token ? playParams.token : null);

                // in case playParams does not already contain `deviceModelContext`, add it if needed
                if (!playParams.deviceModelContext && supportsHLS(this.videojsInstance)) {
                    playParams.deviceModelContext = DeviceModelContextEnum.apple_native;
                }

                return this.apiService
                    .getArticleAssetPlayConfig(playParams)
                    .then(config => {
                        // since fetching is async, the player may be stopped, and we do not want to start play
                        if (!this.stopped) {
                            this.resetQualitySelection();
                            this.player.src(this.getAndInitPlaySourcesFromConfig(config, playParams));
                        } else {
                            this.player.removeClass('vjs-waiting');
                        }
                    })
                    .catch(ex => {
                        this.player.removeClass('vjs-waiting');
                        throw ex;
                    });
            } else {
                return Promise.reject('No API service available');
            }
        }
    }

    play(playConfig: PlayConfig) {
        this.stopped = false;
        if (this.castSender && this.castSender.isConnected()) {
            console.error('video-player: play() is not supported when chromecast is connected');
        } else {
            this.resetQualitySelection();
            this.player.src(this.getAndInitPlaySourcesFromConfig(playConfig));

            if (this.initParams.fullscreen) {
                this.player.requestFullscreen();
            }
        }
    }

    setPoster(posterUrl: string) {
        this.player.poster(posterUrl);
    }

    // update the HTML of the overlay plugin
    updateOverlay(el: HTMLElement) {
        if (this.player) {
            const overlayComponent = this.player.overlay;
            if (overlayComponent) {
                overlayComponent.updateContent(el);
            }
        }
    }

    destroy() {
        this.stop();
        this.playerLoggerService.destroy();

        if (this.castSender) {
            this.castSender.removeOnConnectedListener(this.onConnectedListener);
            this.castSender.removeOnPlayStateListener(this.onPlayStateListener);
        }
        if (this.player) {
            this.player.dispose();
        }
        this.player = null;
        this.emeVideoElement = null;
        this.currentAudioTrack = null;
        this.currentTextTrack = null;
        this.currentTime = -1;
        this.lastErrorTime = 0;
        this.retryCounter = 0;
    }

    getPlayer(): any {
        return this.player;
    }

    // stop the player, end the session in case of chromecast
    // if it's currently playing, pause it.
    // reset the player to its initial state
    stop() {
        if (this.continueTimeout) {
            clearTimeout(this.continueTimeout);
            this.continueTimeout = null;
        }
        if (!this.stopped) {
            this.stopped = true;
            this.firstPlayingEvent = true;
            if (this.player) {
                if (this.player.isFullscreen()) {
                    this.player.exitFullscreen();
                }
                if (false === this.player.ended()) {
                    this.player.pause();
                    // only if we have not already caught the 'ended' event
                    // Be aware that the `stopped` emit also send along all kinds of info, so call _before_ disposing player
                    if (this.localPlayConfig) {
                        this.playerLoggerService.onStop();
                    }
                }
                this.player.removeClass('vjs-waiting');
                this.player.reset();
            }
        }
    }

    isStopped(): boolean {
        return this.stopped;
    }

    private getAndInitPlaySourcesFromConfig(playConfig: PlayConfig, playParams: PlayParams = null) {
        this.localPlayConfig = playConfig;

        // simple assumption: either support FPS or Widevine
        const supportsFPS = supportsHLS(this.videojsInstance);
        const supportsWidevine = !supportsFPS;
        // usable HLS sources are supported without DRM (protectionInfo) or when FPS is supported
        const hlsSource =
            playConfig.entitlements.find(
                entitlement => entitlement.type === MimeTypeHls && (supportsFPS || entitlement.protectionInfo === null)
            ) || null;
        // usable Dash sources are supported without DRM or when Widevine is supported
        const dashSource =
            playConfig.entitlements.find(
                entitlement => entitlement.type === MimeTypeDash && (supportsWidevine || entitlement.protectionInfo === null)
            ) || null;
        const mp4Source = playConfig.entitlements.find(entitlement => entitlement.type === MimeTypeMp4) || null;

        const textTracks = playConfig.subtitles.map(track => ({
            kind: track.kind,
            src: track.src,
            srclang: track.srclang,
            label: track.label,
            enabled: track.srclang === playConfig.subtitleLocale,
        }));
        let trackParam = null;
        let pickedSource = null;

        if ((supportsFPS || (dashSource === null && mp4Source === null)) && hlsSource !== null) {
            // when native HLS (indicated by support for FPS), or no other sources available; prefer HLS
            // NO tracks for HLS, tracks are part of the HLS manifest
            trackParam = {};
            pickedSource = hlsSource;
        } else if (dashSource !== null) {
            trackParam = {textTracks};
            pickedSource = dashSource;
        } else if (mp4Source !== null) {
            trackParam = {textTracks};
            pickedSource = mp4Source;
        }

        if (pickedSource !== null && trackParam !== null) {
            this.playerLoggerService.onStart(
                playConfig.pulseToken,
                PlayerDeviceTypes.default,
                pickedSource.protocol,
                pickedSource.encryptionType,
                playConfig.localTimeDelta,
                true
            );
            return [this.getPlaySourceFromEntitlement(pickedSource, playParams, trackParam)];
        }
        console.error('No source was sound in the play config', playConfig);
        return [];
    }

    private resetQualitySelection() {
        if (!this.initParams || !this.initParams.qualitySelector || typeof this.player.qualityLevels !== 'function') {
            return;
        }
        const levels = this.player.qualityLevels();
        for (let index = 0; index < levels.length; index++) {
            levels[index].enabled = true;
        }
        this.player.trigger('qualityselectionchange');
    }

    private getPlaySourceFromEntitlement(entitlement: PlayEntitlement, playParams: PlayParams, trackParam: any) {
        const emeOptions = getEmeOptionsFromEntitlement(this.videojsInstance, entitlement);
        return {
            src: entitlement.src,
            type: entitlement.type,
            protocol: entitlement.protocol,
            encryptionType: entitlement.encryptionType,
            playParams,
            ...emeOptions,
            ...trackParam,
        };
    }

    // videojs-contrib-eme only adds its 'encrypted' listener to the tech that is active when the player is first ready.
    // With the chromecast tech first in the techOrder, that is a div, and the html5 tech loaded later never gets the listener.
    // Without it, DASH streams that only carry their PSSH in the init segment (not in the MPD) never request a license.
    // Each newly loaded tech triggers 'ready' on the player, so (re)attach the listeners to every new video element.
    private bindEmeToVideoTech() {
        // the plugin's own ready callback runs first and handles the initial tech, if it's a video element
        this.player.ready(() => {
            const el = this.player.tech(true).el();
            this.emeVideoElement = el instanceof HTMLVideoElement ? el : null;
        });
        this.player.on('ready', () => {
            const el = this.player.tech(true).el();
            if (el instanceof HTMLVideoElement && el !== this.emeVideoElement) {
                this.emeVideoElement = el;
                this.player.eme.setupEmeListeners();
                this.bindLegacyFairplay(el);
            }
        });
    }

    // setupEmeListeners() only adds the 'encrypted' listener when the browser has MediaKeys, which Safari does. Safari's
    // HLS FairPlay still announces keys with the legacy 'webkitneedkey' event, and the plugin adds that listener only
    // when initLegacyFairplay() is called, for the tech element at that moment. After player.reset() the tech gets a new
    // video element, which would otherwise never request the certificate or license.
    private bindLegacyFairplay(el: HTMLVideoElement) {
        if ((window as any).WebKitMediaKeys && !this.legacyFairplayElements.has(el)) {
            this.player.eme.initLegacyFairplay();
            this.legacyFairplayElements.add(el);
        }
    }

    private bindEvents() {
        if (this.castSender) {
            this.castSender.addOnConnectedListener(this.onConnectedListener);
            this.castSender.addOnPlayStateListener(this.onPlayStateListener);
        }
        this.player.on('error', this.onErrorListener);

        this.player.on('playing', () => {
            if (this.localPlayConfig) {
                if (this.firstPlayingEvent) {
                    this.firstPlayingEvent = false;
                    if (this.localPlayConfig && this.localPlayConfig.currentTime > 0) {
                        this.player.currentTime(this.localPlayConfig.currentTime);
                    }
                    if (this.localPlayConfig && this.localPlayConfig.continuePaused) {
                        this.player.pause();
                    }
                }
                this.checkSelectedTracks();
                this.playerLoggerService.onPlaying();
            }
        });

        this.player.on('pause', () => {
            if (this.localPlayConfig) {
                this.checkSelectedTracks();
                if (this.player.paused() && !this.player.ended()) {
                    if (this.localPlayConfig) {
                        this.playerLoggerService.onPause();
                    }
                }
            }
        });

        this.player.on('ended', () => {
            if (this.localPlayConfig) {
                this.checkSelectedTracks();
                if (this.localPlayConfig) {
                    this.playerLoggerService.onStop();
                }
            }
        });

        const skipIntroComponent = this.player.skipIntro;

        this.player.on('timeupdate', () => {
            const tempTime = Math.ceil(this.player.currentTime()) || 0;
            if (this.currentTime !== tempTime) {
                this.currentTime = tempTime;

                if (this.localPlayConfig) {
                    this.checkSelectedTracks();
                    this.playerLoggerService.onCurrentTimeUpdated(this.currentTime);
                }

                const skipIntroConfig = this.getSkipIntroConfig();

                if (skipIntroConfig && skipIntroComponent) {
                    if (skipIntroConfig.start <= this.currentTime && skipIntroConfig.end >= this.currentTime) {
                        skipIntroComponent.trigger('show');
                    } else {
                        skipIntroComponent.trigger('hide');
                    }
                }
            }
        });

        if (skipIntroComponent) {
            skipIntroComponent.on('skip', () => {
                const skipIntroConfig = this.getSkipIntroConfig();
                if (skipIntroConfig) {
                    this.player.currentTime(skipIntroConfig.end);
                }
            });
        }

        this.player.on('durationchange', () => {
            if (this.localPlayConfig) {
                this.checkSelectedTracks();
                this.playerLoggerService.onDurationUpdated(this.player.duration());
            }
        });

        this.player.on('loadedmetadata', () => {
            if (this.localPlayConfig) {
                const selectedSource = this.player.currentSource();
                const textTracks = selectedSource.textTracks || [];

                textTracks.forEach((track: any) => {
                    this.player.addRemoteTextTrack(track, false);
                });

                const audioTrackList = this.player.audioTracks();
                if (audioTrackList && audioTrackList.length > 0) {
                    // set default tracks when available
                    this.setDefaultAudioTrack();
                    this.setDefaultTextTrack();
                    this.metadataLoaded = true;
                } else {
                    // unfortunately there is no reliable way to know when iOS native binding to text-tracks is done
                    // (even after first play event, this is not true), so we resort to an old fashioned timeout
                    setTimeout(() => {
                        this.setDefaultAudioTrack();
                        this.setDefaultTextTrack();
                        this.metadataLoaded = true;
                    }, 1000);
                }
            }
        });
    }

    getCastSender() {
        return this.castSender;
    }

    private checkSelectedTracks() {
        if (!this.metadataLoaded) {
            return false;
        }

        let selectedAudioTrack = '';
        let selectedTextTrack = '';
        let selectedResolution = null;

        const videoWidth = this.player.videoWidth();
        const videoHeight = this.player.videoHeight();

        if (videoWidth > 0 && videoHeight > 0) {
            selectedResolution = videoWidth + 'x' + videoHeight;
        }

        const tracks = this.player.textTracks() as any;
        for (let i = 0; i < tracks.length; i++) {
            if (tracks[i].mode === 'showing' && tracks[i].kind === 'subtitles') {
                selectedTextTrack = tracks[i].language;
            }
        }

        const audioTracks = this.player.audioTracks();
        for (let i = 0; i < audioTracks.length; i++) {
            if (audioTracks[i].enabled) {
                selectedAudioTrack = audioTracks[i].language;
                break;
            }
        }

        if (this.localPlayConfig) {
            this.playerLoggerService.updateProperties({
                textTrack: selectedTextTrack,
                audioTrack: selectedAudioTrack,
                resolution: selectedResolution,
            });
        }

        if (this.currentTextTrack !== null && this.currentTextTrack !== selectedTextTrack) {
            if (this.localPlayConfig) {
                this.playerLoggerService.onTextTrackChanged(selectedTextTrack);
            }
        }

        this.currentTextTrack = selectedTextTrack;

        if (this.currentAudioTrack !== null && this.currentAudioTrack !== selectedAudioTrack) {
            if (this.localPlayConfig) {
                this.playerLoggerService.onAudioTrackChanged(selectedAudioTrack);
            }
        }
        this.currentAudioTrack = selectedAudioTrack;
    }

    private setDefaultTextTrack() {
        if (this.localPlayConfig && this.localPlayConfig.subtitleLocale) {
            const tracks = this.player.textTracks();
            for (let i = 0; i < tracks.length; i++) {
                // textTracks is not a real array so no iterators here
                if (tracks[i].mode !== 'disabled') {
                    tracks[i].mode = 'disabled';
                }
            }
            // it must be split up in to two loops, because two 'showing' items will break
            for (let i = 0; i < tracks.length; i++) {
                const trackLocale = getISO6391Locale(tracks[i].language);
                if (trackLocale === this.localPlayConfig.subtitleLocale.toLowerCase() && tracks[i].kind === 'subtitles') {
                    tracks[i].mode = 'showing';
                    break;
                }
            }
        }
    }

    private setDefaultAudioTrack() {
        if (this.localPlayConfig && this.localPlayConfig.audioLocale) {
            const audioTracks = this.player.audioTracks();
            for (let i = 0; i < audioTracks.length; i++) {
                const trackLocale = getISO6391Locale(audioTracks[i].language);
                if (
                    (this.localPlayConfig.audioLocale && trackLocale === this.localPlayConfig.audioLocale.toLowerCase()) ||
                    (this.localPlayConfig.audioLocale === '' && i === 0)
                ) {
                    audioTracks[i].enabled = true;
                    break;
                }
            }
        }
    }

    private onErrorListener = () => {
        if (this.localPlayConfig) {
            const error = this.player.error();
            if (error && error.code) {
                const retryConfig: RetryConfig = this.initParams.retryConfig;
                // determine resume time
                const resumeAt = Math.floor(this.player.currentTime()) || 0;
                const now = Date.now();

                // Error 3 handling: limit to maxRetryNum
                if (retryConfig && error.code === 3 && this.retryCounter < retryConfig.maxRetryNum) {
                    // if last error was more than retryWindow milliseconds ago, reset the time and counter
                    if (now - this.lastErrorTime > retryConfig.retryWindowMs) {
                        this.retryCounter = 1;
                        this.lastErrorTime = Date.now();
                    } else {
                        this.retryCounter++;
                    }

                    this.player.pause();

                    // Clear error state
                    this.player.error(null);

                    // load() forces rebuffering
                    this.player.load();

                    // after the metadata is available, resume play
                    new Promise<void>(resolve => {
                        const onMeta = () => {
                            this.player.off('loadedmetadata', onMeta);
                            resolve();
                        };
                        this.player.on('loadedmetadata', onMeta);

                        // If loadedmetadata never fires, don't hang forever
                        setTimeout(() => {
                            this.player.off('loadedmetadata', onMeta);
                            resolve();
                        }, 5000);
                    }).then(() => {
                        // check if the player got destroyed in the meantime
                        if (this.player && !this.stopped) {
                            this.player.currentTime(resumeAt);
                        }
                    });
                } else {
                    this.playerLoggerService.onError(JSON.stringify(error));
                }
            }
        }
    };

    private onConnectedListener = (info: ChromecastConnectionInfo) => {
        if (!this.player) {
            return;
        }

        const fsButton = this.player.controlBar.getChild('fullscreenToggle');
        if (info.connected) {
            this.player.addClass('vjs-chromecast-connected');
            if (fsButton) {
                fsButton.hide();
            }
        } else {
            this.player.removeClass('vjs-chromecast-connected');
            if (fsButton) {
                fsButton.show();
            }
        }

        if (info.connected && this.player.currentType() !== 'application/vnd.chromecast') {
            this.continueWithCurrentSources();
        }
    };

    private onPlayStateListener = (state: chrome.cast.media.PlayerState, info: ChromecastPlayInfo) => {
        if (state === null || state === chrome.cast.media.PlayerState.IDLE) {
            this.player.removeClass('vjs-chromecast-has-media');

            if (this.player.currentType() === 'application/vnd.chromecast') {
                // chromecast could have become IDLE due to closed connection,
                // so check if no longer connected to continue with current sources after a small timeout
                setTimeout(() => {
                    if (this.castSender && !this.castSender.isConnected()) {
                        this.continueWithCurrentSources();
                    }
                }, 300);
            }
        } else {
            this.player.addClass('vjs-chromecast-has-media');
        }
    };

    private continueWithCurrentSources() {
        const currentSources = this.player.currentSources();
        const continuePaused = this.player.paused();

        if (!this.stopped && currentSources && currentSources.length > 0 && currentSources[0].playParams && this.player.currentType()) {
            this.stop();

            this.player.addClass('vjs-waiting');
            this.continueTimeout = setTimeout(() => {
                this.continueTimeout = null;
                this.playByParams({
                    ...currentSources[0].playParams,
                    continuePaused,
                });
            }, 3000);
        }
    }

    private getSkipIntroConfig() {
        if (this.localPlayConfig) {
            return this.localPlayConfig.skipIntro;
        } else if (this.castSender) {
            const remoteConfig = this.castSender.getPlayConfig();
            if (remoteConfig && remoteConfig.skipIntro) {
                return remoteConfig.skipIntro;
            }
        }
        return null;
    }
}
