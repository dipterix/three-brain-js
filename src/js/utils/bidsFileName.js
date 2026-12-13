/**
 * A download's file name in the BIDS style,
 * `sub-<label>_datetime-<YYYYMMDDTHHmmss>_<suffix>.<extension>`, for example
 * `sub-yaeldemo001_datetime-20261212T180000_controllerstate.json`.
 *
 * BIDS labels and suffixes are alphanumeric: "-" joins a key to its value and
 * "_" separates the key-value pairs. So everything else is dropped from the
 * subject code (`yael_demo_001` becomes `yaeldemo001`), and `suffix` must be
 * alphanumeric too. The time is local.
 */
function bidsFileName({ subject, suffix, extension, date = new Date() } = {}) {
  const pad = ( n ) => String( n ).padStart( 2, "0" );
  const stamp = `${ date.getFullYear() }${ pad( date.getMonth() + 1 ) }${ pad( date.getDate() ) }T` +
    `${ pad( date.getHours() ) }${ pad( date.getMinutes() ) }${ pad( date.getSeconds() ) }`;
  const label = String( subject ?? "" ).replaceAll( /[^A-Za-z0-9]/g, "" ) || "Unknown";
  return `sub-${ label }_datetime-${ stamp }_${ suffix }.${ extension }`;
}

export { bidsFileName };
