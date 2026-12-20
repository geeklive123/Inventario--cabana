<?php
namespace App\Services;

class QrBankException extends \RuntimeException {
    public function __construct(public readonly string $issue,public readonly bool $uncertain=false,public readonly ?string $bankId=null) {
        parent::__construct('No se pudo verificar la operación bancaria. Consulte su estado antes de repetir el cobro.');
    }
}
