import { useEffect } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { Layout } from './components/Layout';
import { AppProvider } from './lib/app-context';
import { BookingPage } from './pages/Booking';
import { EsimCheckoutPage, EsimPage } from './pages/Esim';
import { IntlCheckoutPage, IntlResultsPage } from './pages/International';
import { TourCheckoutPage, TourPage, ToursPage } from './pages/Tours';
import { InsuranceCheckoutPage, InsurancePage } from './pages/Insurance';
import { RentalCheckoutPage, RentalsPage } from './pages/Rentals';
import { HotelCheckoutPage, HotelPage, HotelResultsPage } from './pages/Hotels';
import { CheckoutPage } from './pages/Checkout';
import { HomePage } from './pages/Home';
import { ManagePage } from './pages/Manage';
import { AuthPage, FlightStatusPage, ForgotPasswordPage, HelpPage, UnsubscribePage } from './pages/Misc';
import { AccountPage } from './pages/Account';
import { ArticlePage, BlogPage, CmsPageRoute, CmsPreviewEntry, InspirationPage } from './pages/Content';
import { DestinationPage, DestinationsPage } from './pages/Destinations';
import { OffersPage } from './pages/Offers';
import { SiteProvider } from './lib/cms';
import { ResultsPage } from './pages/Results';
import { BusResultsPage } from './pages/Bus';
import { BusCheckoutPage, BusSeatsPage } from './pages/BusTrip';
import { NewSupportPage, SupportHomePage, SupportTicketPage } from './pages/Support';
import { DemoGatewayPage, TicketPrintPage } from './preview/DemoPages';
import { isDemo } from './lib/mode';
import { StorefrontPageRoute } from './components/Storefront';

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

/** The customer booking site. Rendered live at "/" and against demo data at /preview/customer. */
export function CustomerApp() {
  return (
    <AppProvider>
      <SiteProvider>
      <ScrollTop />
      <Layout>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/flights" element={<ResultsPage />} />
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/bus" element={<BusResultsPage />} />
          <Route path="/bus/trip/:tripId" element={<BusSeatsPage />} />
          <Route path="/bus/checkout" element={<BusCheckoutPage />} />
          <Route path="/esim" element={<EsimPage />} />
          <Route path="/esim/checkout" element={<EsimCheckoutPage />} />
          <Route path="/international" element={<IntlResultsPage />} />
          <Route path="/international/checkout" element={<IntlCheckoutPage />} />
          <Route path="/hotels" element={<HotelResultsPage />} />
          <Route path="/hotels/checkout" element={<HotelCheckoutPage />} />
          <Route path="/hotels/:hotelId" element={<HotelPage />} />
          <Route path="/insurance" element={<InsurancePage />} />
          <Route path="/insurance/checkout" element={<InsuranceCheckoutPage />} />
          <Route path="/rentals" element={<RentalsPage />} />
          <Route path="/rentals/checkout" element={<RentalCheckoutPage />} />
          <Route path="/tours" element={<ToursPage />} />
          <Route path="/tours/checkout" element={<TourCheckoutPage />} />
          <Route path="/tours/:slug" element={<TourPage />} />
          <Route path="/booking/:ref" element={<BookingPage />} />
          <Route path="/ticket/:ref" element={<TicketPrintPage />} />
          <Route path="/manage" element={<ManagePage />} />
          <Route path="/status" element={<FlightStatusPage />} />
          <Route path="/help" element={<HelpPage />} />
          <Route path="/unsubscribe" element={<UnsubscribePage />} />
          <Route path="/support" element={<SupportHomePage />} />
          <Route path="/support/new" element={<NewSupportPage />} />
          <Route path="/support/:ref" element={<SupportTicketPage />} />
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/register" element={<AuthPage mode="register" />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/account" element={<AccountPage />} />
          {isDemo() && <Route path="/pay/:ref" element={<DemoGatewayPage />} />}
          {/* Website content managed in the CMS. */}
          <Route path="/inspiration" element={<InspirationPage />} />
          <Route path="/offers" element={<OffersPage />} />
          <Route path="/inspiration/:slug" element={<ArticlePage />} />
          <Route path="/blog" element={<BlogPage />} />
          <Route path="/blog/:slug" element={<ArticlePage />} />
          <Route path="/destinations" element={<DestinationsPage />} />
          <Route path="/destinations/:slug" element={<DestinationPage />} />
          <Route path="/cms-preview" element={<CmsPreviewEntry />} />
          {/* 7.6: an agency storefront's own pages. */}
          <Route path="/p/:slug" element={<StorefrontPageRoute />} />
          <Route path="*" element={<CmsPageRoute />} />
        </Routes>
      </Layout>
      </SiteProvider>
    </AppProvider>
  );
}
