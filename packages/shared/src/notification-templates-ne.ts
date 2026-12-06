import type { NotificationChannel, NotificationEvent } from './notifications';
import type { TemplateSeed } from './notification-templates';

/**
 * Nepali notification templates (7.1). DRAFT translations: a Nepali reviewer must check them before Nepali is
 * offered to customers (see docs/languages.md). Variables are the same as the English templates'. References,
 * PNRs, amounts, dates and links stay as they are (Latin digits), so they can be copied into other systems.
 *
 * SMS in Devanagari is sent as Unicode: 70 characters a part instead of 160, so a Nepali SMS can cost more parts.
 * Sync creates these alongside the English ones; edited templates are never overwritten.
 */
const SIGN = '\n\n— YatraHyve';

type Text = { subject?: string; body: string };
const NE: Partial<Record<`${NotificationEvent}:${NotificationChannel}`, Text>> = {
  'REGISTRATION:EMAIL': {
    subject: 'YatraHyve मा स्वागत छ, {{name}}',
    body: 'नमस्ते {{name}},\n\nतपाईंको YatraHyve खाता तयार छ। आफ्ना बुकिङहरू हेर्न, यात्रीहरू सुरक्षित गर्न र छिटो भुक्तानी गर्न {{email}} बाट साइन इन गर्नुहोस्।\n\n{{webUrl}}' + SIGN,
  },
  'PASSWORD_RESET_CODE:EMAIL': {
    subject: '{{code}} तपाईंको YatraHyve पासवर्ड रिसेट कोड हो',
    body: 'तपाईंको YatraHyve पासवर्ड रिसेट कोड\n\n{{code}}\n\nयो {{minutes}} मिनेटमा समाप्त हुन्छ। तपाईंले यो मागेको होइन भने यो इमेललाई बेवास्ता गर्न सक्नुहुन्छ।' + SIGN,
  },
  'PASSWORD_RESET_CODE:SMS': { body: '{{code}} तपाईंको YatraHyve पासवर्ड रिसेट कोड हो। {{minutes}} मिनेटमा समाप्त हुन्छ।' },
  'EMAIL_VERIFICATION_CODE:EMAIL': {
    subject: '{{code}} तपाईंको YatraHyve प्रमाणीकरण कोड हो',
    body: 'नमस्ते {{name}},\n\nआफ्नो इमेल ठेगाना प्रमाणित गर्न YatraHyve मा यो कोड हाल्नुहोस्:\n\n{{code}}\n\nयो {{minutes}} मिनेटमा समाप्त हुन्छ। तपाईंले YatraHyve खाता बनाउनुभएको होइन भने यो इमेललाई बेवास्ता गर्न सक्नुहुन्छ।' + SIGN,
  },
  'PHONE_VERIFICATION_CODE:SMS': { body: '{{code}} तपाईंको YatraHyve प्रमाणीकरण कोड हो। {{minutes}} मिनेटमा समाप्त हुन्छ।' },
  'BOOKING_CONFIRMED:EMAIL': {
    subject: '{{reference}} का सिटहरू होल्डमा छन्: {{payBy}} भित्र भुक्तानी गर्नुहोस्',
    body: 'नमस्ते {{name}},\n\nएयरलाइनले तपाईंका सिटहरू होल्डमा राखेको छ।\n\n{{itinerary}}\n\nबुकिङ: {{reference}}\nजम्मा: {{total}}\nभुक्तानी गर्ने अन्तिम समय: {{payBy}}\n\nत्यस समयसम्म भुक्तानी नभए एयरलाइनले सिटहरू छोड्छ। यहाँ भुक्तानी गर्नुहोस् वा बुकिङ हेर्नुहोस्:\n{{manageUrl}}' + SIGN,
  },
  'PAYMENT_CONFIRMED:EMAIL': {
    subject: '{{reference}} को भुक्तानी प्राप्त भयो',
    body: 'नमस्ते {{name}},\n\nबुकिङ {{reference}} को लागि तपाईंको {{total}} भुक्तानी प्राप्त भयो। हामी अहिले तपाईंको टिकट जारी गर्दैछौं र छिट्टै इमेलमा पठाउनेछौं।\n\n{{itinerary}}\n\n{{manageUrl}}' + SIGN,
  },
  'PAYMENT_CONFIRMED:SMS': { body: 'YatraHyve: {{reference}} को {{total}} भुक्तानी प्राप्त भयो। ई-टिकट इमेलमा आउँछ।' },
  'TICKET_ISSUED:EMAIL': {
    subject: 'तपाईंको YatraHyve ई-टिकट — PNR {{pnr}} ({{reference}})',
    body: 'नमस्ते {{name}},\n\nतपाईंको टिकट जारी भयो।\n\nPNR: {{pnr}}\nबुकिङ: {{reference}}\n\n{{itinerary}}\n\nतपाईंको ई-टिकट संलग्न छ। बुकिङ व्यवस्थापनबाट जुनसुकै बेला डाउनलोड गर्न पनि सकिन्छ:\n{{manageUrl}}' + SIGN,
  },
  'TICKET_ISSUED:SMS': { body: 'YatraHyve: {{reference}} को टिकट जारी भयो, PNR {{pnr}}। {{manageUrl}}' },
  'ESIM_DELIVERED:EMAIL': {
    subject: 'तपाईंको ट्राभल eSIM तयार छ ({{reference}})',
    body: 'नमस्ते {{name}},\n\nतपाईंको eSIM इन्स्टल गर्न तयार छ।\n\n{{itinerary}}\n\nसंलग्न PDF मा QR कोड र चरणहरू छन्। यात्रा अघि Wi-Fi मा इन्स्टल गर्नुहोस् र यसलाई राखिराख्नुहोस्: eSIM एक पटक मात्र इन्स्टल गर्न सकिन्छ। पुगेपछि मोबाइल डाटा र रोमिङका लागि यसलाई अन गर्नुहोस्।\n\nबुकिङ व्यवस्थापनमा पनि जुनसुकै बेला QR कोड हेर्न सकिन्छ:\n{{manageUrl}}' + SIGN,
  },
  'ESIM_DELIVERED:SMS': { body: 'YatraHyve: {{reference}} को eSIM तयार छ। यहाँबाट इन्स्टल गर्नुहोस् {{manageUrl}}' },
  'ESIM_DELIVERY_DELAYED:EMAIL': {
    subject: '{{reference}} को eSIM ढिलो भएको छ',
    body: 'नमस्ते {{name}},\n\nमाफ गर्नुहोस्: हामीले अहिलेसम्म आपूर्तिकर्ताबाट तपाईंको eSIM पाउन सकेका छैनौं।\n\n{{itinerary}}\n\nहाम्रो टोली यसमा लागिरहेको छ। {{refundHours}} घण्टाभित्र दिन नसके हामी पूरै रकम फिर्ता गर्नेछौं। तपाईंले केही गर्नु पर्दैन; दुवै अवस्थामा हामी इमेल गर्नेछौं।\n\n{{manageUrl}}' + SIGN,
  },
  'HOTEL_CONFIRMED:EMAIL': {
    subject: 'तपाईंको होटल पक्का भयो ({{reference}})',
    body: 'नमस्ते {{name}},\n\nहोटलले तपाईंको बसाइ पक्का गरेको छ।\n\n{{itinerary}}\n\nपुष्टि नम्बर: {{pnr}}\nबुकिङ: {{reference}}\n\nतपाईंको होटल भाउचर संलग्न छ: चेक-इनमा फोटो परिचयपत्रसहित देखाउनुहोस्। रद्द गर्ने सर्तहरू भाउचरमा र बुकिङ व्यवस्थापनमा छन्:\n{{manageUrl}}' + SIGN,
  },
  'HOTEL_CONFIRMED:SMS': { body: 'YatraHyve: {{reference}} को होटल पक्का भयो, सन्दर्भ {{pnr}}। {{manageUrl}}' },
  'TOUR_CONFIRMED:EMAIL': {
    subject: 'तपाईंको टुर पक्का भयो ({{reference}})',
    body: 'नमस्ते {{name}},\n\nतपाईंका स्थानहरू पक्का भएका छन्।\n\n{{itinerary}}\n\nपुष्टि नम्बर: {{pnr}}\nबुकिङ: {{reference}}\n\nतपाईंको टुर भाउचर संलग्न छ: भेट्ने ठाउँमा देखाउनुहोस्। भेट्ने ठाउँ, समावेश कुराहरू र रद्द गर्ने सर्तहरू भाउचरमा र बुकिङ व्यवस्थापनमा छन्:\n{{manageUrl}}' + SIGN,
  },
  'TOUR_CONFIRMED:SMS': { body: 'YatraHyve: {{reference}} को टुर पक्का भयो, सन्दर्भ {{pnr}}। {{manageUrl}}' },
  'POLICY_ISSUED:EMAIL': {
    subject: 'तपाईंको यात्रा बीमा पोलिसी ({{reference}})',
    body: 'नमस्ते {{name}},\n\nतपाईंको यात्रा बीमा पोलिसी जारी भयो।\n\n{{itinerary}}\n\nपोलिसी नम्बर: {{pnr}}\nबुकिङ: {{reference}}\n\nतपाईंको पोलिसी तालिका संलग्न छ: यात्राभर बीमकको आपतकालीन नम्बरसहित साथमा राख्नुहोस्। सुरक्षाहरू, फ्री-लुक अवधि र दाबी गर्ने तरिका तालिकामा र बुकिङ व्यवस्थापनमा छन्:\n{{manageUrl}}' + SIGN,
  },
  'POLICY_ISSUED:SMS': { body: 'YatraHyve: {{reference}} को यात्रा बीमा जारी भयो, पोलिसी {{pnr}}। {{manageUrl}}' },
  'RENTAL_CONFIRMED:EMAIL': {
    subject: 'तपाईंको गाडी भाडा पक्का भयो ({{reference}})',
    body: 'नमस्ते {{name}},\n\nचालकसहितको तपाईंको गाडी पक्का भयो।\n\n{{itinerary}}\n\nपुष्टि नम्बर: {{pnr}}\nबुकिङ: {{reference}}\n{{driver}}\n\nतपाईंको भाडा भाउचर संलग्न छ: लिन आउँदा चालकलाई देखाउनुहोस्। समावेश कुराहरू र रद्द गर्ने सर्तहरू भाउचरमा र बुकिङ व्यवस्थापनमा छन्:\n{{manageUrl}}' + SIGN,
  },
  'RENTAL_CONFIRMED:SMS': { body: 'YatraHyve: {{reference}} को गाडी भाडा पक्का भयो, सन्दर्भ {{pnr}}। {{manageUrl}}' },
  'RENTAL_DRIVER_ASSIGNED:EMAIL': {
    subject: '{{reference}} का लागि तपाईंको चालक',
    body: 'नमस्ते {{name}},\n\nतपाईंको चालक तोकिएको छ।\n\n{{itinerary}}\n\nचालक: {{driver}}\nपुष्टि नम्बर: {{pnr}}\n\nचालकले तपाईंलाई लिने ठेगानामा भेट्नेछन्। बुकिङ व्यवस्थापन:\n{{manageUrl}}' + SIGN,
  },
  'RENTAL_DRIVER_ASSIGNED:SMS': { body: 'YatraHyve: {{reference}} को चालक: {{driver}}। {{manageUrl}}' },
  'BOOKING_CANCELLED:EMAIL': {
    subject: 'बुकिङ {{reference}} रद्द भयो',
    body: 'नमस्ते {{name}},\n\nतपाईंको बुकिङ {{reference}} रद्द गरिएको छ।\n\n{{itinerary}}\n\nरकम फिर्ता हुनुपर्ने भए स्वीकृत हुनेबित्तिकै हामी इमेल गर्नेछौं।\n\n{{manageUrl}}' + SIGN,
  },
  'REFUND_UPDATE:EMAIL': {
    subject: '{{reference}} को रकम फिर्ता: {{refundStatus}}',
    body: 'नमस्ते {{name}},\n\nबुकिङ {{reference}} को {{refundAmount}} रकम फिर्ता {{refundStatus}}।\n\n{{refundDetail}}\n\n{{manageUrl}}' + SIGN,
  },
  'SUPPORT_TICKET_RECEIVED:EMAIL': {
    subject: 'हामीले तपाईंको अनुरोध {{ticketReference}} पायौं: {{subject}}',
    body: 'नमस्ते {{name}},\n\nसम्पर्क गर्नुभएकोमा धन्यवाद। तपाईंको अनुरोध {{ticketReference}} हाम्रो सहायता टोलीसँग छ र हामी इमेलबाट जवाफ दिनेछौं। सामान्यतया एक कार्यदिनभित्र जवाफ दिन्छौं।\n\nयहाँ पढ्न र जवाफ दिन सक्नुहुन्छ:\n{{ticketUrl}}' + SIGN,
  },
  'SUPPORT_TICKET_REPLY:EMAIL': {
    subject: 'Re: {{subject}} [{{ticketReference}}]',
    body: 'नमस्ते {{name}},\n\nहाम्रो सहायता टोलीले तपाईंको अनुरोध {{ticketReference}} मा जवाफ दिएको छ:\n\n{{message}}\n\nयहाँ जवाफ दिनुहोस्:\n{{ticketUrl}}' + SIGN,
  },
  'TRAVEL_REMINDER:EMAIL': {
    subject: 'भोलि भेटौंला: {{reference}}',
    body: 'नमस्ते {{name}},\n\nतपाईंको उडान नजिकिँदै छ भन्ने सम्झना।\n\n{{itinerary}}\n\nPNR: {{pnr}}\nपहिलो प्रस्थान: {{departure}}\n\nकृपया प्रस्थानभन्दा कम्तीमा एक घण्टा अघि फोटो परिचयपत्रसहित विमानस्थल पुग्नुहोस्। तपाईंको ई-टिकट बुकिङ व्यवस्थापनमा छ:\n{{manageUrl}}' + SIGN,
  },
  'TRAVEL_REMINDER:SMS': { body: 'YatraHyve: तपाईंको उडान {{departure}}, PNR {{pnr}}। फोटो परिचयपत्रसहित १ घण्टा अघि पुग्नुहोस्।' },
  'AGENCY_APPLICATION_RECEIVED:EMAIL': {
    subject: '{{agencyName}} को आवेदन प्राप्त भयो',
    body: 'नमस्ते,\n\nधन्यवाद। हामीले {{agencyName}} ({{agencyCode}}) को YatraHyve Business आवेदन पायौं र सामान्यतया दुई कार्यदिनभित्र तपाईंका कागजातहरू जाँच्नेछौं।\n\nयहाँ यसको अवस्था हेर्न वा हामीले सोधेका प्रश्नको जवाफ दिन सक्नुहुन्छ:\n{{portalUrl}}' + SIGN,
  },
  'AGENCY_CHANGES_REQUESTED:EMAIL': {
    subject: 'तपाईंको YatraHyve Business आवेदनमा परिवर्तन चाहिन्छ',
    body: 'नमस्ते,\n\nहामीले {{agencyName}} ({{agencyCode}}) को आवेदन हेर्यौं र स्वीकृत गर्नुअघि तपाईंबाट केही चाहिन्छ:\n\n{{reason}}\n\nसाइन इन गर्नुहोस्, परिवर्तन गर्नुहोस् र आवेदन फेरि पठाउनुहोस्:\n{{portalUrl}}' + SIGN,
  },
  'AGENCY_APPROVED:EMAIL': {
    subject: '{{agencyName}} YatraHyve Business मा स्वीकृत भयो',
    body: 'नमस्ते,\n\n{{agencyName}} ({{agencyCode}}) स्वीकृत भयो। तपाईंको टोली अब YatraHyve Business मा साइन इन गर्न सक्छ:\n{{portalUrl}}\n\nवालेटबाट बुकिङको भुक्तानी गर्न हाम्रो खातामा रकम ट्रान्सफर गर्नुहोस् र पोर्टलमा जम्मा रेकर्ड गर्नुहोस्।' + SIGN,
  },
  'AGENCY_REJECTED:EMAIL': {
    subject: 'तपाईंको YatraHyve Business आवेदन',
    body: 'नमस्ते,\n\nहामीले {{agencyName}} ({{agencyCode}}) लाई YatraHyve Business का लागि स्वीकृत गर्न सकेनौं।\n\nकारण: {{reason}}\n\nतपाईं यसलाई सच्याउन सक्नुहुन्छ भने साइन इन गर्नुहोस्, आवेदन अद्यावधिक गरेर फेरि पठाउनुहोस्:\n{{portalUrl}}' + SIGN,
  },
  'AGENCY_SUSPENDED:EMAIL': {
    subject: '{{agencyName}} YatraHyve Business मा निलम्बित छ',
    body: 'नमस्ते,\n\nहामीले YatraHyve Business मा {{agencyName}} ({{agencyCode}}) लाई निलम्बन गरेका छौं, त्यसैले तपाईंको टोलीले अहिले बुकिङ गर्न सक्दैन।\n\nकारण: {{reason}}\n\nयो मिलाउन यो इमेलको जवाफ दिनुहोस्।' + SIGN,
  },
  'AGENCY_DEACTIVATED:EMAIL': {
    subject: 'तपाईंको YatraHyve Business खाता बन्द भयो',
    body: 'नमस्ते,\n\n{{agencyName}} ({{agencyCode}}) को YatraHyve Business खाता अब बन्द छ।\n\nकारण: {{reason}}\n\nयो गल्ती हो जस्तो लाग्छ भने यो इमेलको जवाफ दिनुहोस्।' + SIGN,
  },
  'AGENCY_PASSWORD_RESET_CODE:EMAIL': {
    subject: 'तपाईंको YatraHyve Business पासवर्ड रिसेट कोड',
    body: 'नमस्ते,\n\nतपाईंको YatraHyve Business पासवर्ड रिसेट गर्ने कोड {{code}} हो। यो {{minutes}} मिनेटमा समाप्त हुन्छ।\n\nतपाईंले यो मागेको होइन भने यो इमेललाई बेवास्ता गर्न सक्नुहुन्छ; तपाईंको पासवर्ड परिवर्तन भएको छैन।' + SIGN,
  },
  'WALLET_TRANSACTION:EMAIL': {
    subject: '{{what}}: {{amount}} ({{agencyCode}})',
    body: 'नमस्ते,\n\n{{agencyName}} को वालेटमा {{what}}।\n\nरकम: {{amount}}\nअहिलेको मौज्दात: {{balance}}\nसन्दर्भ: {{reference}}\n{{note}}\n\nपूरा विवरण YatraHyve Business मा छ।' + SIGN,
  },
  'WALLET_ALERT:EMAIL': {
    subject: 'वालेट सूचना: {{alert}} ({{agencyCode}})',
    body: 'नमस्ते,\n\n{{agencyName}} को वालेटमा {{alert}}।\n\nखर्च गर्न उपलब्ध: {{available}}\nमौज्दात: {{balance}}\nक्रेडिट सीमा: {{creditLimit}}\nप्रयोगमा रहेको क्रेडिट: {{outstanding}}\n\nYatraHyve Business मा टप अप वा भुक्तानी गर्नुहोस्: {{portalUrl}}\n\nयी सूचनाहरू वालेट पेजमा परिवर्तन गर्न सकिन्छ।' + SIGN,
  },
  'MARKETING_CAMPAIGN:EMAIL': {
    subject: '{{subject}}',
    body: 'नमस्ते {{name}},\n\n{{content}}' + SIGN + '\n\nतपाईंले YatraHyve बाट अफर र समाचार पाउन सहमति दिनुभएकाले यो पाउनुभएको हो। सदस्यता हटाउन: {{unsubscribeUrl}}',
  },
  'TRIP_APPROVAL_REQUESTED:EMAIL': {
    subject: 'स्वीकृति चाहियो: {{travellers}} का लागि {{reference}}',
    body: 'नमस्ते,\n\n{{travellers}} का लागि {{product}} बुकिङ ({{amount}}) {{companyName}} को यात्रा नीतिभन्दा बाहिर छ र तपाईंको स्वीकृति चाहिन्छ (तह {{level}})।\n\nनीतिभन्दा बाहिर: {{violations}}\nदिइएको कारण: {{reason}}\n\nस्वीकृत नभएसम्म बुकिङको भुक्तानी गर्न सकिँदैन, र होल्ड गरिएको भाडा समाप्त हुन सक्छ, त्यसैले छिट्टै निर्णय गर्नुहोस्:\n{{portalUrl}}' + SIGN,
  },
  'TRIP_APPROVED:EMAIL': {
    subject: 'स्वीकृत: {{travellers}} का लागि {{reference}}',
    body: 'नमस्ते,\n\n{{travellers}} का लागि बुकिङ {{reference}} स्वीकृत भयो। अब यसको भुक्तानी गर्न सक्नुहुन्छ।\n\nटिप्पणी: {{note}}\n\n{{portalUrl}}' + SIGN,
  },
  'TRIP_DECLINED:EMAIL': {
    subject: 'अस्वीकृत: {{travellers}} का लागि {{reference}}',
    body: 'नमस्ते,\n\n{{travellers}} का लागि बुकिङ {{reference}} अस्वीकृत भयो, र भुक्तानी नभएको बुकिङ रद्द गरिएको छ।\n\nटिप्पणी: {{note}}\n\n{{portalUrl}}' + SIGN,
  },
  'SCHEDULED_REPORT:EMAIL': {
    subject: '{{reportName}}: {{period}}',
    body: 'नमस्ते,\n\n{{period}} को तपाईंको सुरक्षित रिपोर्ट {{reportName}} CSV ({{rows}} पङ्क्ति) को रूपमा संलग्न छ।\n\nयसलाई परिवर्तन गर्न वा इमेल रोक्न यहाँ जानुहोस्:\n{{appUrl}}' + SIGN,
  },
  'CORPORATE_INVOICE_ISSUED:EMAIL': {
    subject: '{{period}} को बिल {{number}}',
    body: 'नमस्ते,\n\n{{period}} को {{companyName}} बिल {{number}} तयार छ: {{total}}, {{dueDate}} भित्र तिर्नुपर्ने।\n\nलागत केन्द्र अनुसारको विवरणसहित हेर्न र PDF वा CSV डाउनलोड गर्न YatraHyve Business मा जानुहोस्:\n{{portalUrl}}' + SIGN,
  },
};

/** The Nepali version of a default template, or undefined when there is none. */
export function nepaliTemplate(t: Pick<TemplateSeed, 'event' | 'channel'>): Text | undefined {
  return NE[`${t.event}:${t.channel}`];
}

/** The email footers per language. */
export const EMAIL_FOOTERS = {
  en: { account: 'You received this because of activity on your YatraHyve booking or account.', marketing: 'You received this because you agreed to offers and news from YatraHyve.' },
  ne: { account: 'तपाईंको YatraHyve बुकिङ वा खातामा भएको गतिविधिका कारण तपाईंले यो पाउनुभएको हो।', marketing: 'तपाईंले YatraHyve बाट अफर र समाचार पाउन सहमति दिनुभएकाले यो पाउनुभएको हो।' },
} as const;
