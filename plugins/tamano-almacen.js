// Config plugin: sube el tope de AsyncStorage en Android (6 MB por defecto) a 50 MB.
// Con servidor el teléfono guarda solo lo reciente, pero un negocio con muchas deudas abiertas puede
// acercarse a 6 MB con los meses; este margen evita que deje de guardar.
const { withGradleProperties } = require('expo/config-plugins');

module.exports = function tamanoAlmacen(config, { megas = 50 } = {}) {
  return withGradleProperties(config, (c) => {
    c.modResults = c.modResults.filter((p) => !(p.type === 'property' && p.key === 'AsyncStorage_db_size_in_MB'));
    c.modResults.push({ type: 'property', key: 'AsyncStorage_db_size_in_MB', value: String(megas) });
    return c;
  });
};
