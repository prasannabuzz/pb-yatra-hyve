/**
 * 7.6: the header of a customer document: the storefront's name and colour for a storefront booking, with a line
 * naming YatraHyve as the booking platform; YatraHyve's own otherwise.
 */
export interface PdfBrandable {
  storefront?: { name: string; color: string } | null;
}

export function pdfBrand(b: PdfBrandable, fallbackColor: string) {
  const sf = b.storefront;
  return sf
    ? { name: sf.name, color: /^#[0-9a-fA-F]{6}$/.test(sf.color) ? sf.color : fallbackColor, platform: `Booked on YatraHyve, the booking platform ${sf.name} uses` }
    : { name: 'YatraHyve', color: fallbackColor, platform: null };
}
