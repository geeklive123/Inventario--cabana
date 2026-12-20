<?php
namespace Tests\Fakes;

use App\Contracts\QrBankAdapter;
use App\Models\QrPaymentAttempt;

/** Test fixture: never bound or exposed by the application. */
class FakeQrBankAdapter implements QrBankAdapter {
    public function generate(QrPaymentAttempt $attempt): array { return ['status'=>'pending','id'=>'fake-qr']; }
    public function check(QrPaymentAttempt $attempt): array { return ['status'=>'pending']; }
}
