//------------------------------------------------------------------------------
import type { Enums, Vec2i } from "@3dverse/livelink.core";

//------------------------------------------------------------------------------
import type { FrameMetaData } from "@livelink.base/rendering/streaming/FrameMetaData";
import type { EncodedFrame } from "@livelink.base/rendering/streaming/EncodedFrame";
import type { EncodedFrameConsumer } from "@livelink.base/rendering/streaming/EncodedFrameConsumer";
import { FrameDecoder } from "@livelink.base/rendering/streaming/FrameDecoder";

/**
 * A decoder that uses the WebCodecs API to decode video frames.
 *
 * This decoder is hardware accelerated (if supported) and is the most efficient
 * way to decode video frames.
 *
 * This decoder is only available in browsers that support the WebCodecs API.
 *
 * @see https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API
 *
 * @category Streaming
 */
export class WebCodecsDecoder extends FrameDecoder<VideoFrame> {
    /**
     * Find a supported codec that can be decoded by the WebCodecs API.
     *
     * This method can be used to check if the WebCodecs API is supported by the browser.
     *
     * If the WebCodecs API is not supported, this method will return null.
     *
     * If the WebCodecs API is supported, this method will return the best codec that is supported by the browser.
     *
     * If no codec is supported by the browser, this method will return null.
     *
     * @returns The codec that is supported by the browser, or null if the WebCodecs API is not supported or no codec is supported by the browser.
     */
    public static async findSupportedCodec(): Promise<Enums.CodecType | null> {
        if (typeof VideoDecoder === "undefined") {
            console.debug("WebCodecs not supported");
            return null;
        }

        for (const codec of this.#codecs.keys()) {
            const supportedConfig = await WebCodecsDecoder.#findSupportedConfig({ codec });
            if (supportedConfig) {
                console.debug("Found a supported codec", supportedConfig.codec);
                return codec;
            }
        }

        console.debug("No supported web codec found");
        return null;
    }

    /**
     * A map of codecs supported by Livelink.core and their corresponding WebCodecs codec strings.
     */
    static get #codecs(): ReadonlyMap<Enums.CodecType, string[]> {
        return Object.freeze(
            new Map<Enums.CodecType, string[]>([
                ["h265", ["hvc1.1.6.L123.00"]],
                ["h264", ["avc1.42001E", "avc1.42002A", "avc1.42E01E", "avc1.64001f", "avc1.42002A"]],
            ]),
        );
    }

    /**
     * Find a supported configuration for the given codec and frame dimensions.
     */
    static async #findSupportedConfig({
        codec,
        frame_dimensions,
    }: {
        codec: Enums.CodecType;
        frame_dimensions?: Vec2i;
    }): Promise<VideoDecoderConfig | null> {
        if (typeof VideoDecoder === "undefined") {
            return null;
        }

        if (!WebCodecsDecoder.#codecs.has(codec)) {
            return null;
        }

        const codecs = WebCodecsDecoder.#codecs.get(codec)!;
        const config: VideoDecoderConfig = {
            codec: "",
            codedWidth: frame_dimensions?.[0],
            codedHeight: frame_dimensions?.[1],
            optimizeForLatency: true,
        };

        const hardwareAccelerations = ["prefer-hardware", "prefer-software", "no-preference"] as const;

        for (const hardwareAcceleration of hardwareAccelerations) {
            // Skipping hardware decoding for H264, as it has delay issues.
            if (codec === "h264" && hardwareAcceleration === "prefer-hardware") {
                continue;
            }

            for (const hXXX_codec of codecs) {
                config.codec = hXXX_codec;
                const supportedConfig = await VideoDecoder.isConfigSupported({ ...config, hardwareAcceleration });
                if (supportedConfig.supported && supportedConfig.config) {
                    return supportedConfig.config;
                }
            }
        }

        return null;
    }

    /**
     * The decoder instance.
     */
    #decoder: VideoDecoder | null = null;

    /**
     *
     */
    #video_decoder_config: VideoDecoderConfig | null = null;

    /**
     * The codec and the frame dimensions the decoder was last asked for.
     */
    #codec: Enums.CodecType | null = null;
    #frame_dimensions: Vec2i | null = null;

    /**
     * How many resizes were asked for, whether one is choosing its configuration, and the frames received meanwhile.
     */
    #resize_count: number = 0;
    #is_resizing: boolean = false;
    #held_frames: EncodedFrame[] = [];

    /**
     * A flag to indicate if the first frame has been received.
     */
    #first_frame: boolean = true;

    /**
     * A stack to store the meta data of the received frames.
     * Metadata are popped as soon as their corresponding frame is decoded.
     */
    #meta_data_map: Map<number, FrameMetaData> = new Map();

    /**
     * A reference to the last decoded frame.
     */
    #last_frame: VideoFrame | null = null;

    /**
     * Configure the decoder with the codec and frame dimensions.
     * This method replaces the constructor to allow for async initialization.
     */
    override async configure({
        codec,
        frame_dimensions,
    }: {
        codec: Enums.CodecType;
        frame_dimensions: Vec2i;
    }): Promise<EncodedFrameConsumer> {
        this.release();

        const supportedConfig = await WebCodecsDecoder.#findSupportedConfig({
            codec,
            frame_dimensions,
        });

        if (!supportedConfig) {
            throw new Error("Codec not supported");
        }

        this.#decoder = new VideoDecoder({
            output: this.#onFrameDecoded,
            error: (e): void => console.error(e.message),
        });

        this.#first_frame = true;
        this.#codec = codec;
        this.#frame_dimensions = [frame_dimensions[0], frame_dimensions[1]];
        this.#video_decoder_config = supportedConfig;
        this.#decoder.configure(this.#video_decoder_config);
        console.debug("Codec configured", this.#video_decoder_config);

        return this;
    }

    /**
     * Resize the decoder with the new frame dimensions.
     *
     * @param params
     * @param params.frame_dimensions - The new frame dimensions
     */
    override async resize({ frame_dimensions }: { frame_dimensions: Vec2i }): Promise<void> {
        if (!this.#decoder || !this.#codec || !this.#frame_dimensions) {
            return;
        }

        // A frame of no size, as a surface has before it is laid out, is none to decode.
        if (frame_dimensions[0] <= 0 || frame_dimensions[1] <= 0) {
            return;
        }

        if (frame_dimensions[0] === this.#frame_dimensions[0] && frame_dimensions[1] === this.#frame_dimensions[1]) {
            return;
        }
        this.#frame_dimensions = [frame_dimensions[0], frame_dimensions[1]];

        // The configuration is chosen again for the new size: the codec string kept from another size may not
        // decode this one, and configuring a decoder with what it does not support closes it. Frames wait meanwhile;
        // of several resizes, the last one configures.
        const resize = ++this.#resize_count;
        this.#is_resizing = true;
        const supportedConfig = await WebCodecsDecoder.#findSupportedConfig({ codec: this.#codec, frame_dimensions });
        if (resize !== this.#resize_count) {
            return;
        }
        this.#is_resizing = false;

        if (supportedConfig) {
            this.#first_frame = true;
            this.#video_decoder_config = supportedConfig;
            this.#decoder.configure(supportedConfig);
        } else {
            console.error("No supported configuration to decode frames of", frame_dimensions);
        }

        const held_frames = this.#held_frames;
        this.#held_frames = [];
        for (const encoded_frame of held_frames) {
            this.consumeEncodedFrame({ encoded_frame });
        }
    }

    /**
     * Release any resources used by the decoder.
     */
    override release(): void {
        this.#last_frame?.close();
        this.#decoder?.close();
        this.#meta_data_map.clear();
        // A resize still choosing its configuration is given up.
        ++this.#resize_count;
        this.#is_resizing = false;
        this.#held_frames = [];
    }

    /**
     * Consume an encoded frame.
     *
     * @param params
     * @param params.encoded_frame - The encoded frame
     */
    override consumeEncodedFrame({ encoded_frame }: { encoded_frame: EncodedFrame }): void {
        if (this.#is_resizing) {
            this.#held_frames.push(encoded_frame);
            return;
        }

        const chunk = new EncodedVideoChunk({
            timestamp: encoded_frame.meta_data.frame_counter,
            type: this.#first_frame ? "key" : "delta",
            data: new Uint8Array(
                encoded_frame.video_stream.buffer,
                encoded_frame.video_stream.byteOffset,
                encoded_frame.video_stream.byteLength,
            ),
        });

        this.#first_frame = false;
        this.#meta_data_map.set(encoded_frame.meta_data.frame_counter, encoded_frame.meta_data);
        this.#decoder!.decode(chunk);
    }

    /**
     * Called when a frame is decoded.
     */
    #onFrameDecoded = (decoded_frame: VideoFrame): void => {
        if (this.#last_frame) {
            this.#last_frame.close();
        }

        const meta_data = this.#meta_data_map.get(decoded_frame.timestamp);
        if (!meta_data) {
            console.error("No meta data for frame", decoded_frame.timestamp);
            decoded_frame.close();
            return;
        }

        this._onFrameDecoded({
            decoded_frame: {
                pixels: decoded_frame,
                dimensions_in_pixels: [decoded_frame.displayWidth, decoded_frame.displayHeight],
                meta_data,
            },
        });
        this.#meta_data_map.delete(decoded_frame.timestamp);
        this.#last_frame = decoded_frame;
    };
}
