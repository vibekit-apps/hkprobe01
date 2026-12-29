// The app's own payment settings, read when the app starts.
'use strict';

module.exports = {
  currency: 'USD', // three letters: USD, EUR, JPY, KWD... amounts are whole numbers of its smallest unit
                   // as Intl counts it, not always as people do (TWD: 100 is NT$1.00): see ./client.js
  hours: 48,       // how long an order stays open for the buyer to pay
  maxOpen: 10,     // unpaid orders one person can have at once
};
