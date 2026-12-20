<?php
namespace App\Contracts;

use App\Models\QrPaymentAttempt;

/** Interface only. No real or simulated provider is registered in application configuration. */
interface QrBankAdapter {
    public function generate(QrPaymentAttempt $attempt): array;
    public function check(QrPaymentAttempt $attempt): array;
}
