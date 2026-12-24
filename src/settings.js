/** May this stored or incoming value be used for this setting? (The settings file can be edited by hand, so types are checked properly.) */
function validSetting(defaults, key, value) {
  if (!Object.prototype.hasOwnProperty.call(defaults, key)) return false;
  if (Array.isArray(defaults[key])) return Array.isArray(value) && value.length <= 500 && value.every((x) => typeof x === "string"); // favorites
  return typeof value === typeof defaults[key];
}

module.exports = { validSetting };
