<?php
namespace App\Services;

use App\Models\QrPaymentAttempt;

/** El contrato bancario no garantiza aún la correlación comercial. */
class QrReferenceVerifier {
    public function verify(QrPaymentAttempt $attempt,array $bankResult): bool { return false; }
}
