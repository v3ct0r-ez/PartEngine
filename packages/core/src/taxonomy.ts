/**
 * Built-in component taxonomy: 2-level (group → category) with English slugs,
 * a reference-designator code prefix per category, and the recognition fields
 * (parameters) per category. Variant types are modelled as an ENUM field on a
 * single category (e.g. capacitor dielectric, diode type) instead of separate
 * categories. This is the seed source; admins can still add/edit categories.
 * Categories added here also reach existing installations (see SeedService).
 */
import type { FieldTemplate } from './category-fields.js';

export interface TaxonomyCategory {
  slug: string;
  name: string;
  codePrefix: string;
  fields: FieldTemplate[];
}
export interface TaxonomyGroup {
  slug: string;
  name: string;
  categories: TaxonomyCategory[];
}

// Compact field builders.
const Q = (key: string, label: string, unit?: string, required = false): FieldTemplate => ({ key, label, type: 'QUANTITY', unit, required });
const EN = (key: string, label: string, options: string[], required = false): FieldTemplate => ({ key, label, type: 'ENUM', options, required });
const ST = (key: string, label: string): FieldTemplate => ({ key, label, type: 'STRING' });
const NU = (key: string, label: string): FieldTemplate => ({ key, label, type: 'NUMBER' });
const BO = (key: string, label: string): FieldTemplate => ({ key, label, type: 'BOOLEAN' });

const FOOTPRINT = ['0201', '0402', '0603', '0805', '1206', '1210', '1812', '2010', '2512', 'Assiale', 'Radiale'];
const MOUNT = ['SMD', 'THT'];
// Chips and modules work over a range, not at one voltage.
const SUPPLY = [Q('voltage_min', 'Tensione min', 'V'), Q('voltage_max', 'Tensione max', 'V')];

export const TAXONOMY: TaxonomyGroup[] = [
  {
    slug: 'passive',
    name: 'Componenti passivi',
    categories: [
      { slug: 'resistors', name: 'Resistori', codePrefix: 'R', fields: [
        Q('resistance', 'Valore', 'Ω', true), Q('tolerance', 'Tolleranza', '%'), Q('power', 'Potenza', 'W'),
        EN('technology', 'Tecnologia', ['Thick Film', 'Thin Film', 'Metal Film', 'Wirewound', 'Carbon']),
        Q('temp_coefficient', 'Coeff. termico', 'ppm/°C'), EN('mount', 'Montaggio', MOUNT),
        EN('footprint', 'Footprint', FOOTPRINT), EN('series', 'Serie', ['E6', 'E12', 'E24', 'E48', 'E96', 'E192']) ] },
      { slug: 'trimmers', name: 'Trimmer', codePrefix: 'RV', fields: [
        Q('resistance', 'Valore', 'Ω', true), Q('tolerance', 'Tolleranza', '%'), Q('power', 'Potenza', 'W'),
        NU('turns', 'Giri'), EN('mount', 'Montaggio', MOUNT), ST('package', 'Formato') ] },
      { slug: 'potentiometers', name: 'Potenziometri', codePrefix: 'RV', fields: [
        Q('resistance', 'Valore', 'Ω', true), EN('taper', 'Curva', ['Lineare', 'Logaritmica']),
        Q('power', 'Potenza', 'W'), NU('turns', 'Giri') ] },
      { slug: 'capacitors', name: 'Condensatori', codePrefix: 'C', fields: [
        Q('capacitance', 'Capacità', 'F', true), Q('voltage', 'Tensione', 'V'), Q('tolerance', 'Tolleranza', '%'),
        EN('dielectric', 'Dielettrico', ['C0G', 'NP0', 'X5R', 'X7R', 'X8R', 'Y5V', 'Elettrolitico', 'Tantalio', 'Film', 'Mica', 'Supercondensatore']),
        Q('esr', 'ESR', 'Ω'), Q('ripple_current', 'Corrente ripple', 'A'), BO('polarized', 'Polarizzato'),
        EN('mount', 'Montaggio', MOUNT), EN('footprint', 'Footprint', [...FOOTPRINT, 'Case A', 'Case B', 'Case C', 'Case D']),
        ST('case_size', 'Dimensioni') ] },
      { slug: 'inductors', name: 'Induttori', codePrefix: 'L', fields: [
        Q('inductance', 'Induttanza', 'H', true), Q('tolerance', 'Tolleranza', '%'), Q('current_rated', 'Corrente nominale', 'A'),
        Q('current_saturation', 'Corrente saturazione', 'A'), Q('dcr', 'DCR', 'Ω'), BO('shielded', 'Schermato'),
        Q('srf', 'Freq. autorisonanza', 'Hz'), EN('mount', 'Montaggio', MOUNT), ST('package', 'Formato') ] },
      { slug: 'transformers', name: 'Trasformatori', codePrefix: 'T', fields: [
        EN('transformer_type', 'Tipo', ['Rete', 'Elevatore', 'Impulsi / flyback', 'Segnale / audio', 'Corrente']),
        Q('power', 'Potenza', 'W'), Q('primary_voltage', 'Tensione primario', 'V'),
        Q('secondary_voltage', 'Tensione secondario', 'V'), Q('primary_current', 'Corrente primario', 'A'),
        Q('secondary_current', 'Corrente secondario', 'A'), ST('turns_ratio', 'Rapporto spire'),
        Q('inductance', 'Induttanza primario', 'H'), Q('inductance_tolerance', 'Tolleranza induttanza', '%'),
        Q('leakage_inductance', 'Induttanza dispersa', 'H'), Q('primary_dcr', 'Resistenza primario (DCR)', 'Ω'),
        Q('secondary_dcr', 'Resistenza secondario (DCR)', 'Ω'), Q('working_frequency', 'Frequenza di lavoro', 'Hz'),
        Q('isolation_voltage', 'Tensione isolamento', 'V'), EN('mount', 'Montaggio', MOUNT), ST('case_size', 'Formato') ] },
      { slug: 'ferrites', name: 'Ferriti', codePrefix: 'FB', fields: [
        Q('impedance', 'Impedenza @100MHz', 'Ω'), Q('current_rated', 'Corrente nominale', 'A'), Q('dcr', 'DCR', 'Ω'),
        EN('footprint', 'Footprint', FOOTPRINT) ] },
      { slug: 'thermistors', name: 'Termistori NTC/PTC', codePrefix: 'RT', fields: [
        EN('type', 'Tipo', ['NTC', 'PTC'], true), Q('resistance', 'Resistenza a 25 °C', 'Ω', true), Q('beta', 'Beta', 'K'),
        Q('tolerance', 'Tolleranza', '%'), EN('mount', 'Montaggio', MOUNT), ST('package', 'Formato') ] },
      { slug: 'varistors', name: 'Varistori', codePrefix: 'MOV', fields: [
        Q('voltage', 'Tensione di lavoro', 'V', true), Q('clamping_voltage', 'Tensione di clamp', 'V'),
        Q('energy', 'Energia', 'J'), Q('surge_current', 'Corrente di picco', 'A'), ST('diameter', 'Diametro'),
        EN('mount', 'Montaggio', MOUNT) ] },
      { slug: 'resistor_networks', name: 'Reti resistive', codePrefix: 'RN', fields: [
        Q('resistance', 'Valore', 'Ω', true), NU('elements', 'Numero di resistori'),
        EN('circuit', 'Schema', ['Isolati', 'Comune', 'Terminazione']), Q('tolerance', 'Tolleranza', '%'),
        Q('power', 'Potenza', 'W'), EN('mount', 'Montaggio', MOUNT), ST('package', 'Package') ] },
      { slug: 'crystals', name: 'Quarzi e risonatori', codePrefix: 'Y', fields: [
        EN('type', 'Tipo', ['Quarzo', 'Risonatore ceramico'], true), Q('frequency', 'Frequenza', 'Hz', true),
        Q('load_capacitance', 'Capacità di carico', 'F'), Q('frequency_tolerance', 'Tolleranza (ppm)', 'ppm'),
        Q('esr', 'ESR', 'Ω'), EN('mount', 'Montaggio', MOUNT), ST('package', 'Package') ] },
    ],
  },
  {
    slug: 'semiconductors',
    name: 'Semiconduttori',
    categories: [
      { slug: 'diodes', name: 'Diodi', codePrefix: 'D', fields: [
        EN('type', 'Tipo', ['Standard', 'Segnale', 'Raddrizzatore', 'Zener', 'Schottky', 'TVS', 'Fast', 'Varicap'], true),
        Q('vf', 'Tensione diretta Vf', 'V'), Q('if_forward', 'Corrente diretta If', 'A'),
        Q('vr_reverse', 'Tensione inversa Vr', 'V'), Q('vz_zener', 'Tensione Zener Vz', 'V'),
        Q('power', 'Potenza', 'W'), ST('package', 'Package') ] },
      { slug: 'leds', name: 'LED', codePrefix: 'D', fields: [
        EN('color', 'Colore', ['Rosso', 'Verde', 'Blu', 'Bianco', 'Giallo', 'Arancione', 'RGB', 'RGBW', 'IR', 'UV']),
        Q('color_temperature', 'Temperatura del bianco', 'K'),
        Q('vf', 'Tensione diretta', 'V'), Q('if_forward', 'Corrente diretta', 'A'),
        Q('luminous_intensity', 'Intensità luminosa', 'mcd'), Q('wavelength', 'Lunghezza d\'onda', 'nm'),
        Q('viewing_angle', 'Angolo di visione', '°'), EN('mount', 'Montaggio', MOUNT), EN('footprint', 'Footprint', [...FOOTPRINT, '2835', '3528', '5050', '3 mm', '5 mm', '10 mm']) ] },
      // With a driver inside (WS2812, SK6812…): they need a supply and a data signal.
      { slug: 'addressable_leds', name: 'LED indirizzabili', codePrefix: 'D', fields: [
        EN('color', 'Colori', ['RGB', 'RGBW', 'RGB + 2 bianchi', 'Bianco']), ST('chip', 'Driver integrato'),
        Q('color_temperature', 'Temperatura del bianco', 'K'), ...SUPPLY,
        EN('led_protocol', 'Segnale dati', ['1 filo', '1 filo + riserva', '2 fili (dati e clock)']),
        Q('signal_rate', 'Velocità dati', 'bit/s'), ST('channel_current', 'Corrente per colore'),
        ST('channel_intensity', 'Intensità per colore'), ST('channel_wavelength', 'Lunghezza d\'onda per colore'),
        Q('viewing_angle', 'Angolo di visione', '°'), EN('body_color', 'Colore del corpo', ['Bianco', 'Nero']),
        EN('mount', 'Montaggio', MOUNT),
        EN('footprint', 'Footprint', ['1010', '1515', '2020', '2427', '3535', '5050', '5 mm', '8 mm']) ] },
      { slug: 'bjts', name: 'Transistor BJT', codePrefix: 'Q', fields: [
        EN('type', 'Tipo', ['NPN', 'PNP'], true), Q('vceo', 'VCEO', 'V'), Q('ic', 'Corrente IC', 'A'),
        NU('hfe', 'hFE'), Q('ft', 'Freq. transizione', 'Hz'), Q('power', 'Potenza', 'W'), ST('package', 'Package') ] },
      { slug: 'mosfets', name: 'MOSFET', codePrefix: 'Q', fields: [
        EN('channel', 'Canale', ['N', 'P'], true), Q('vds', 'VDS', 'V'), Q('id', 'ID', 'A'),
        Q('rds_on', 'RDS(on)', 'Ω'), Q('vgs_th', 'VGS(th)', 'V'), Q('vgs_max', 'VGS max', 'V'), Q('gate_charge', 'Carica gate', 'C'),
        Q('power', 'Potenza', 'W'), BO('logic_level', 'Logic level'), ST('package', 'Package') ] },
      { slug: 'thyristors', name: 'TRIAC / SCR', codePrefix: 'Q', fields: [
        EN('type', 'Tipo', ['TRIAC', 'SCR', 'DIAC'], true), Q('vdrm', 'VDRM', 'V'), Q('it_rms', 'Corrente IT(rms)', 'A'),
        Q('igt', 'Corrente gate IGT', 'A'), ST('package', 'Package') ] },
      { slug: 'bridge_rectifiers', name: 'Ponti raddrizzatori', codePrefix: 'BR', fields: [
        Q('vr_reverse', 'Tensione inversa Vr', 'V'), Q('if_forward', 'Corrente diretta If', 'A'),
        Q('vf', 'Tensione diretta Vf', 'V'), EN('phases', 'Fasi', ['Monofase', 'Trifase']), ST('package', 'Package') ] },
      { slug: 'igbts', name: 'IGBT', codePrefix: 'Q', fields: [
        Q('vces', 'VCE', 'V'), Q('ic', 'Corrente IC', 'A'), Q('vce_sat', 'VCE(sat)', 'V'), Q('power', 'Potenza', 'W'),
        BO('integrated_diode', 'Diodo integrato'), ST('package', 'Package') ] },
    ],
  },
  {
    slug: 'integrated_circuits',
    name: 'Circuiti integrati',
    categories: [
      { slug: 'logic_ics', name: 'Logica digitale', codePrefix: 'U', fields: [
        ST('family', 'Famiglia'), ST('function', 'Funzione'), ...SUPPLY,
        NU('channels', 'Canali'), ST('package', 'Package') ] },
      { slug: 'microcontrollers', name: 'Microcontrollori', codePrefix: 'IC', fields: [
        ST('family', 'Famiglia'), ST('core', 'Core'), Q('flash', 'Flash', 'B'), Q('ram', 'RAM', 'B'),
        Q('eeprom', 'EEPROM', 'B'), NU('pins', 'Numero pin'), Q('frequency', 'Frequenza', 'Hz'),
        ST('interfaces', 'Interfacce'), ...SUPPLY, ST('package', 'Package') ] },
      { slug: 'memories', name: 'Memorie', codePrefix: 'U', fields: [
        EN('type', 'Tipo', ['Flash', 'EEPROM', 'SRAM', 'DRAM', 'FRAM', 'NAND', 'NOR'], true),
        Q('capacity', 'Capacità', 'B'), EN('interface', 'Interfaccia', ['I2C', 'SPI', 'QSPI', 'Parallel', 'OneWire']),
        ...SUPPLY, ST('package', 'Package') ] },
      { slug: 'op_amps', name: 'Amplificatori operazionali', codePrefix: 'U', fields: [
        NU('channels', 'Canali'), Q('gbw', 'Banda guadagno', 'Hz'), ST('slew_rate', 'Slew rate'),
        ...SUPPLY, Q('input_offset', 'Offset ingresso', 'V'), ST('package', 'Package') ] },
      { slug: 'comparators', name: 'Comparatori', codePrefix: 'U', fields: [
        NU('channels', 'Canali'), ...SUPPLY, EN('output_type', 'Tipo uscita', ['Open collector', 'Open drain', 'Push-pull']),
        Q('propagation_delay', 'Ritardo di propagazione', 's'), Q('input_offset', 'Offset ingresso', 'V'), ST('package', 'Package') ] },
      { slug: 'timers_rtc', name: 'Timer e orologi (RTC)', codePrefix: 'U', fields: [
        EN('type', 'Tipo', ['Timer', 'RTC', 'Timer programmabile'], true), EN('interface', 'Interfaccia', ['I2C', 'SPI']),
        ...SUPPLY, BO('battery_backup', 'Batteria tampone'), ST('package', 'Package') ] },
      { slug: 'oscillators', name: 'Oscillatori', codePrefix: 'OSC', fields: [
        EN('type', 'Tipo', ['XO', 'TCXO', 'VCXO', 'OCXO', 'MEMS']), Q('frequency', 'Frequenza', 'Hz', true), ...SUPPLY,
        Q('stability', 'Stabilità', 'ppm'), EN('output_type', 'Tipo uscita', ['CMOS', 'TTL', 'Clipped sine', 'LVDS']),
        ST('package', 'Package') ] },
      { slug: 'drivers_interfaces', name: 'Driver e interfacce', codePrefix: 'U', fields: [
        ST('function', 'Funzione'), NU('channels', 'Canali'), ...SUPPLY,
        Q('data_rate', 'Velocità dati', 'bit/s'), ST('package', 'Package') ] },
      { slug: 'adc', name: 'Convertitori ADC', codePrefix: 'U', fields: [
        NU('resolution', 'Risoluzione (bit)'), NU('channels', 'Canali'), Q('sample_rate', 'Sample rate', 'Hz'),
        EN('interface', 'Interfaccia', ['I2C', 'SPI', 'Parallel']), ...SUPPLY, ST('package', 'Package') ] },
      { slug: 'dac', name: 'Convertitori DAC', codePrefix: 'U', fields: [
        NU('resolution', 'Risoluzione (bit)'), NU('channels', 'Canali'), Q('settling_time', 'Settling time', 's'),
        EN('interface', 'Interfaccia', ['I2C', 'SPI', 'Parallel']), ...SUPPLY, ST('package', 'Package') ] },
    ],
  },
  {
    slug: 'power',
    name: 'Alimentazione',
    categories: [
      { slug: 'acdc_supplies', name: 'Alimentatori AC/DC', codePrefix: 'PS', fields: [
        Q('input_voltage', 'Tensione ingresso', 'V'), Q('output_voltage', 'Tensione uscita', 'V'),
        Q('output_current', 'Corrente uscita', 'A'), Q('power', 'Potenza', 'W'), Q('efficiency', 'Efficienza', '%') ] },
      { slug: 'dcdc_modules', name: 'Moduli DC/DC', codePrefix: 'PS', fields: [
        EN('type', 'Tipo', ['Step-down', 'Step-up', 'Step-up/down', 'Invertente']), Q('vin_min', 'Vin min', 'V'),
        Q('vin_max', 'Vin max', 'V'), Q('vout', 'Vout', 'V'), Q('iout', 'Iout', 'A'), BO('adjustable', 'Regolabile'),
        BO('isolated', 'Isolato'), ST('dimensions', 'Dimensioni') ] },
      { slug: 'buck_converters', name: 'Convertitori Buck (Step-Down)', codePrefix: 'U', fields: [
        Q('vin_min', 'Vin min', 'V'), Q('vin_max', 'Vin max', 'V'), Q('vout', 'Vout', 'V'), Q('iout', 'Iout', 'A'),
        Q('efficiency', 'Efficienza', '%'), Q('fsw', 'Freq. switching', 'Hz'), BO('enable', 'Enable'),
        BO('feedback', 'Feedback'), BO('adjustable', 'Uscita regolabile'), EN('mount', 'Montaggio', MOUNT), ST('package', 'Package') ] },
      { slug: 'boost_converters', name: 'Convertitori Boost (Step-Up)', codePrefix: 'U', fields: [
        Q('vin_min', 'Vin min', 'V'), Q('vin_max', 'Vin max', 'V'), Q('vout', 'Vout', 'V'), Q('iout', 'Iout', 'A'),
        Q('efficiency', 'Efficienza', '%'), Q('fsw', 'Freq. switching', 'Hz'), ST('package', 'Package') ] },
      { slug: 'buck_boost', name: 'Convertitori Buck-Boost', codePrefix: 'U', fields: [
        Q('vin_min', 'Vin min', 'V'), Q('vin_max', 'Vin max', 'V'), Q('vout', 'Vout', 'V'), Q('iout', 'Iout', 'A'),
        Q('efficiency', 'Efficienza', '%'), Q('fsw', 'Freq. switching', 'Hz'), ST('package', 'Package') ] },
      { slug: 'ldo', name: 'Regolatori lineari (LDO)', codePrefix: 'U', fields: [
        Q('vin_max', 'Vin max', 'V'), Q('vout', 'Vout', 'V'), Q('iout', 'Iout', 'A'), Q('dropout', 'Dropout', 'V'),
        Q('quiescent_current', 'Corrente quiescente', 'A'), BO('adjustable', 'Regolabile'), ST('package', 'Package') ] },
      { slug: 'voltage_references', name: 'Riferimenti di tensione', codePrefix: 'U', fields: [
        Q('vout', 'Tensione', 'V'), Q('tolerance', 'Tolleranza', '%'), Q('temp_coefficient', 'Coeff. termico', 'ppm/°C'),
        Q('iout', 'Corrente', 'A'), ST('package', 'Package') ] },
      { slug: 'bms', name: 'Gestione batterie (BMS)', codePrefix: 'U', fields: [
        NU('cells', 'Celle'), EN('chemistry', 'Chimica', ['Li-ion', 'LiPo', 'LiFePO4', 'NiMH']),
        Q('charge_current', 'Corrente carica', 'A'), Q('voltage', 'Tensione', 'V'), ST('package', 'Package') ] },
      { slug: 'batteries', name: 'Batterie e accumulatori', codePrefix: 'BT', fields: [
        EN('chemistry', 'Chimica', ['Li-ion', 'LiPo', 'LiFePO4', 'NiMH', 'NiCd', 'Alcalina', 'Litio primaria', 'Piombo']),
        Q('voltage', 'Tensione', 'V'), Q('capacity', 'Capacità', 'Ah'), BO('rechargeable', 'Ricaricabile'),
        ST('form_factor', 'Formato') ] },
      // "mounting", not "mount": it tells two holders apart, so it goes in the name.
      { slug: 'battery_holders', name: 'Portabatterie', codePrefix: 'BH', fields: [
        ST('form_factor', 'Formato'), NU('cells', 'Numero di celle'),
        EN('mounting', 'Montaggio', ['SMD', 'THT', 'A pannello', 'Con fili']) ] },
    ],
  },
  {
    slug: 'connectors_cabling',
    name: 'Connettori e cablaggio',
    categories: [
      { slug: 'connectors', name: 'Connettori', codePrefix: 'J', fields: [
        ST('type', 'Tipo'), NU('pins', 'Numero pin'), ST('pitch', 'Passo'), EN('mount', 'Montaggio', MOUNT),
        EN('gender', 'Genere', ['Maschio', 'Femmina']), Q('current_rating', 'Corrente nominale', 'A'),
        Q('voltage_rating', 'Tensione nominale', 'V'), ST('wire_range', 'Sezione cavo') ] },
      { slug: 'terminal_blocks', name: 'Morsettiere', codePrefix: 'X', fields: [
        NU('positions', 'Posizioni'), ST('pitch', 'Passo'), Q('current_rating', 'Corrente nominale', 'A'),
        Q('voltage_rating', 'Tensione nominale', 'V'), ST('wire_gauge', 'Sezione cavo'),
        EN('connection', 'Connessione', ['A vite', 'A molla', 'Push-in', 'A leva', 'Estraibile']), EN('mount', 'Montaggio', MOUNT) ] },
      { slug: 'cables', name: 'Cavi', codePrefix: 'W', fields: [
        NU('conductors', 'Conduttori'), ST('gauge', 'Sezione (AWG)'), Q('length', 'Lunghezza', 'm'),
        BO('shielded', 'Schermato'), Q('voltage_rating', 'Tensione nominale', 'V') ] },
      { slug: 'adapters', name: 'Adattatori', codePrefix: 'J', fields: [
        ST('type', 'Tipo'), EN('gender', 'Genere', ['Maschio', 'Femmina', 'M-F']) ] },
      { slug: 'ic_sockets', name: 'Zoccoli IC', codePrefix: 'XU', fields: [
        EN('type', 'Tipo', ['DIP', 'DIP a tulipano', 'SIP', 'PLCC', 'ZIF']), NU('pins', 'Numero pin'),
        ST('pitch', 'Passo'), ST('width', 'Distanza tra le file'), EN('mount', 'Montaggio', MOUNT) ] },
    ],
  },
  {
    slug: 'sensors_modules',
    name: 'Sensori e moduli',
    categories: [
      { slug: 'sensors', name: 'Sensori', codePrefix: 'SEN', fields: [
        EN('measurand', 'Grandezza', ['Temperatura', 'Umidità', 'Pressione', 'Luce', 'Movimento', 'Corrente', 'Gas', 'Distanza', 'IMU', 'Hall', 'Tensione', 'Suono', 'Peso', 'Vibrazione', 'Livello']),
        EN('interface', 'Interfaccia', ['Analogico', 'I2C', 'SPI', 'UART', 'PWM', '1-Wire']),
        ...SUPPLY, ST('range', 'Range'), ST('accuracy', 'Accuratezza'), ST('i2c_address', 'Indirizzo I2C'),
        EN('mount', 'Montaggio', MOUNT), ST('package', 'Package') ] },
      { slug: 'wireless_modules', name: 'Moduli wireless', codePrefix: 'MOD', fields: [
        EN('protocol', 'Protocollo', ['WiFi', 'Bluetooth', 'BLE', 'LoRa', 'Zigbee', 'NRF24', 'Sub-GHz', 'RFID/NFC']),
        Q('frequency', 'Frequenza', 'Hz'), Q('frequency_min', 'Frequenza min', 'Hz'), Q('frequency_max', 'Frequenza max', 'Hz'),
        EN('interface', 'Interfaccia', ['UART', 'SPI', 'I2C', 'USB']),
        ...SUPPLY, ST('tx_power', 'Potenza TX'), ST('antenna_connector', 'Connettore antenna'),
        ST('chip', 'Chip'), EN('mount', 'Montaggio', MOUNT), ST('case_size', 'Dimensioni') ] },
      { slug: 'gps_gsm_modules', name: 'Moduli GPS/GSM', codePrefix: 'MOD', fields: [
        EN('type', 'Tipo', ['GPS', 'GSM', 'GPRS', 'LTE', 'NB-IoT', 'GNSS']),
        EN('interface', 'Interfaccia', ['UART', 'USB', 'SPI']), ...SUPPLY ] },
      { slug: 'dev_boards', name: 'Schede di sviluppo', codePrefix: 'DEV', fields: [
        ST('platform', 'Piattaforma'), ST('mcu', 'MCU'), ST('connectivity', 'Connettività'), ...SUPPLY ] },
      { slug: 'breakout_modules', name: 'Moduli e breakout', codePrefix: 'MOD', fields: [
        ST('function', 'Funzione'), ST('chip', 'Chip'),
        EN('interface', 'Interfaccia', ['I2C', 'SPI', 'UART', 'USB', 'Analogico', 'Digitale']), ...SUPPLY ] },
      { slug: 'antennas', name: 'Antenne', codePrefix: 'ANT', fields: [
        EN('type', 'Tipo', ['Stilo', 'Filare', 'PCB', 'Ceramica', 'Flessibile']), Q('frequency', 'Frequenza', 'Hz'),
        ST('connector', 'Connettore'), Q('gain', 'Guadagno', 'dBi') ] },
    ],
  },
  {
    slug: 'display_opto',
    name: 'Display e optoelettronica',
    categories: [
      { slug: 'displays', name: 'Display', codePrefix: 'DISP', fields: [
        EN('tech', 'Tecnologia', ['LCD', 'OLED', 'TFT', 'LED', 'e-Paper', 'Segmenti'], true), ST('resolution', 'Risoluzione'),
        ST('size', 'Dimensione'), EN('interface', 'Interfaccia', ['I2C', 'SPI', 'Parallel', 'HDMI', 'RGB']),
        Q('voltage', 'Tensione', 'V'), EN('color', 'Colore', ['Mono', 'RGB', 'Grayscale']) ] },
      { slug: 'optocouplers', name: 'Optoisolatori', codePrefix: 'U', fields: [
        NU('channels', 'Canali'), Q('isolation_voltage', 'Tensione isolamento', 'V'), Q('ctr', 'CTR', '%'),
        EN('output_type', 'Tipo uscita', ['Transistor', 'TRIAC', 'MOSFET', 'Logica']), ST('package', 'Package') ] },
    ],
  },
  {
    slug: 'switching_protection',
    name: 'Commutazione e protezione',
    categories: [
      { slug: 'relays', name: 'Relè', codePrefix: 'K', fields: [
        Q('coil_voltage', 'Tensione bobina', 'V'), EN('coil_type', 'Alimentazione bobina', ['AC', 'DC']), Q('contact_current', 'Corrente contatti', 'A'),
        Q('contact_voltage', 'Tensione contatti', 'V'), EN('contacts', 'Contatti', ['SPST', 'SPDT', 'DPST', 'DPDT', '3PDT', '4PDT']),
        EN('type', 'Tipo', ['Meccanico', 'SSR']), EN('mount', 'Montaggio', MOUNT) ] },
      { slug: 'switches', name: 'Interruttori', codePrefix: 'S', fields: [
        EN('type', 'Tipo', ['Toggle', 'Slide', 'Rocker', 'Rotary', 'DIP']), NU('poles', 'Poli'),
        EN('contacts', 'Contatti', ['SPST', 'SPDT', 'DPST', 'DPDT', '3PDT', '4PDT']),
        Q('current_rating', 'Corrente nominale', 'A'), Q('voltage_rating', 'Tensione nominale', 'V'),
        ST('pitch', 'Passo'), EN('mount', 'Montaggio', MOUNT) ] },
      { slug: 'push_buttons', name: 'Pulsanti', codePrefix: 'S', fields: [
        EN('type', 'Tipo', ['Tattile', 'Momentaneo', 'Bistabile']), Q('current_rating', 'Corrente nominale', 'A'),
        ST('dimensions', 'Dimensioni'), ST('actuation_force', 'Forza attuazione'), EN('mount', 'Montaggio', MOUNT) ] },
      { slug: 'encoders', name: 'Encoder e joystick', codePrefix: 'ENC', fields: [
        EN('type', 'Tipo', ['Encoder incrementale', 'Encoder assoluto', 'Joystick'], true),
        NU('pulses_per_rev', 'Impulsi per giro'), BO('push_button', 'Con pulsante'), ST('dimensions', 'Dimensioni'),
        EN('mount', 'Montaggio', MOUNT) ] },
      { slug: 'fuses', name: 'Fusibili', codePrefix: 'F', fields: [
        Q('current_rating', 'Corrente nominale', 'A'), Q('voltage_rating', 'Tensione nominale', 'V'),
        EN('type', 'Tipo', ['Rapido', 'Ritardato', 'PTC resettabile']),
        EN('form_factor', 'Formato', ['5x20 mm', '6.3x32 mm', 'Lama', 'SMD', 'Radiale']), EN('mount', 'Montaggio', MOUNT) ] },
      { slug: 'fuse_holders', name: 'Portafusibili', codePrefix: 'FH', fields: [
        EN('form_factor', 'Formato fusibile', ['5x20 mm', '6.3x32 mm', '10x38 mm', 'Lama']),
        Q('current_rating', 'Corrente nominale', 'A'), Q('voltage_rating', 'Tensione nominale', 'V'),
        EN('mounting', 'Montaggio', ['SMD', 'THT', 'A pannello', 'Volante', 'Guida DIN']) ] },
    ],
  },
  {
    slug: 'audio',
    name: 'Audio',
    categories: [
      { slug: 'buzzers_speakers', name: 'Buzzer e altoparlanti', codePrefix: 'LS', fields: [
        EN('type', 'Tipo', ['Buzzer attivo', 'Buzzer passivo', 'Altoparlante', 'Capsula piezo'], true),
        Q('voltage', 'Tensione', 'V'), Q('impedance', 'Impedenza', 'Ω'), Q('power', 'Potenza', 'W'),
        Q('frequency', 'Frequenza', 'Hz'), ST('dimensions', 'Dimensioni'), EN('mount', 'Montaggio', MOUNT) ] },
    ],
  },
  {
    slug: 'motors_actuators',
    name: 'Motori e attuatori',
    categories: [
      { slug: 'motors', name: 'Motori', codePrefix: 'M', fields: [
        EN('type', 'Tipo', ['DC', 'Passo-passo', 'Servo', 'BLDC'], true), Q('voltage', 'Tensione', 'V'),
        Q('current', 'Corrente', 'A'), Q('power', 'Potenza', 'W'), NU('rpm', 'RPM'), ST('torque', 'Coppia'),
        NU('steps_per_rev', 'Passi/giro') ] },
      { slug: 'fans', name: 'Ventole', codePrefix: 'M', fields: [
        Q('voltage', 'Tensione', 'V'), Q('current', 'Corrente', 'A'), ST('size', 'Dimensione'),
        ST('airflow', 'Flusso d\'aria'), EN('bearing', 'Cuscinetto', ['Sleeve', 'Ball', 'Hydro']), ST('connector', 'Connettore') ] },
    ],
  },
  {
    slug: 'hardware',
    name: 'Hardware e accessori',
    categories: [
      { slug: 'pcbs', name: 'PCB', codePrefix: 'PCB', fields: [
        NU('layers', 'Strati'), ST('dimensions', 'Dimensioni'), ST('thickness', 'Spessore'),
        EN('finish', 'Finitura', ['HASL', 'ENIG', 'OSP', 'Immersion Silver']) ] },
      { slug: 'heatsinks', name: 'Dissipatori', codePrefix: 'HS', fields: [
        ST('thermal_resistance', 'Resistenza termica (°C/W)'), EN('material', 'Materiale', ['Alluminio', 'Rame']),
        ST('dimensions', 'Dimensioni'), ST('mount', 'Montaggio') ] },
      { slug: 'enclosures', name: 'Contenitori', codePrefix: 'ENC', fields: [
        EN('material', 'Materiale', ['ABS', 'Alluminio', 'Policarbonato', 'Acciaio']), ST('dimensions', 'Dimensioni'),
        ST('ip_rating', 'Grado IP') ] },
      { slug: 'standoffs', name: 'Distanziali', codePrefix: 'STO', fields: [
        EN('material', 'Materiale', ['Ottone', 'Nylon', 'Acciaio', 'Inox']), ST('thread', 'Filettatura'), ST('length', 'Lunghezza') ] },
      { slug: 'screws', name: 'Viteria', codePrefix: 'SCR', fields: [
        ST('type', 'Tipo'), ST('thread', 'Filettatura'), ST('length', 'Lunghezza'),
        EN('head', 'Testa', ['Cilindrica', 'Svasata', 'Bombata', 'Esagonale', 'Senza testa']),
        EN('drive', 'Impronta', ['Croce', 'Taglio', 'Brugola', 'Torx', 'Esagonale']),
        EN('material', 'Materiale', ['Acciaio', 'Inox', 'Nylon', 'Ottone']) ] },
      { slug: 'heat_shrink', name: 'Guaine termorestringenti', codePrefix: 'HST', fields: [
        ST('diameter', 'Diametro'), ST('ratio', 'Rapporto restringimento'), ST('color', 'Colore'), ST('material', 'Materiale') ] },
    ],
  },
];

/** All leaf categories flattened. */
export function taxonomyLeaves(): Array<TaxonomyCategory & { groupSlug: string; groupName: string }> {
  return TAXONOMY.flatMap((g) => g.categories.map((c) => ({ ...c, groupSlug: g.slug, groupName: g.name })));
}
