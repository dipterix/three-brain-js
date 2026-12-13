/**
 * A download's file name in the BIDS style,
 * `sub-<label>_datetime-<YYYYMMDDTHHmmss>_<suffix>.<extension>`, for example
 * `sub-yael_demo_001_datetime-20261212T180000_controllerstate.json`.
 *
 * "-" joins a key to its value, so it may not appear in a value. The subject
 * code keeps its letters, digits and underscores (`yael_demo_001` stays as is)
 * and loses everything else (`yael-demo.001` becomes `yaeldemo001`), and
 * `suffix` must be alphanumeric. The time is local.
 */
function bidsFileName({ subject, suffix, extension, date = new Date() } = {}) {
  const pad = ( n ) => String( n ).padStart( 2, "0" );
  const stamp = `${ date.getFullYear() }${ pad( date.getMonth() + 1 ) }${ pad( date.getDate() ) }T` +
    `${ pad( date.getHours() ) }${ pad( date.getMinutes() ) }${ pad( date.getSeconds() ) }`;
  // no underscores at either end, where they would read as empty parts
  const label = String( subject ?? "" ).replaceAll( /[^A-Za-z0-9_]/g, "" )
    .replace( /^_+|_+$/g, "" ) || "Unknown";
  return `sub-${ label }_datetime-${ stamp }_${ suffix }.${ extension }`;
}

export { bidsFileName };
