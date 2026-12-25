import log from "loglevel";

const LOGGER_NAME = "livelink";
const DEFAULT_LOG_LEVEL: log.LogLevelDesc = "warn";

/**
 * The logger of the Livelink libraries, a [loglevel](https://github.com/pimterry/loglevel) logger.
 *
 * It shows warnings and errors unless told otherwise.
 *
 * @example
 * ```typescript
 * logger.setLevel("debug"); // everything
 * logger.setLevel("silent"); // nothing
 * ```
 *
 * @category Utils
 */
export const logger: log.Logger = log.getLogger(LOGGER_NAME);
logger.setDefaultLevel(DEFAULT_LOG_LEVEL);
