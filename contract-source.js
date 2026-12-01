// Generado automáticamente desde HoneyChainTracker.sol — no editar a mano.
window.HONEY_SOLIDITY = String.raw`// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title  HoneyChainTracker
/// @notice Certificación inmutable de pureza y calidad de miel antes de la compra.
///
/// Los parámetros físico-químicos se escalan x10 para evitar decimales:
///   Humedad   : humidityX10  <= 200    (20.0 %)
///   HMF       : hmfX10       <= 400    (40.0 mg/kg)
///   Delta 13C : deltaC13X10  <= -245   (-24.5 por mil, con signo negativo)
///
/// On-chain  : dictamen booleano por parámetro, huella del informe y certificado.
/// Off-chain : informe técnico completo (cromatografía, notas, espectrometría).
contract HoneyChainTracker {

    enum State { None, PendingAnalysis, Certified, Rejected }

    struct LabResults {
        uint16  humidityX10;
        uint16  hmfX10;
        int256  deltaC13X10;
        bytes32 reportHash;    // SHA-256 del informe completo off-chain
        bytes32 labSignature;  // SHA-256 del payload de resultados firmado
        uint64  timestamp;
    }

    // ─────────────────────────── Actores (inmutables) ───────────────────────────
    address public immutable coop;
    address public immutable lab;
    address public immutable buyer;

    // ─────────────────────────── Estado del lote ───────────────────────────
    string public batchName;
    uint32 public batchKg;
    State  public state;
    bool   public purchased;

    // ─────────────────────────── Límites escalados x10 ───────────────────────────
    uint16 public constant MAX_HUMIDITY_X10  = 200;   // 20.0 %
    uint16 public constant MAX_HMF_X10       = 400;   // 40.0 mg/kg
    int256 public constant MAX_DELTA_C13_X10 = -245;  // -24.5 por mil

    LabResults public results;
    bool public humidityOk;
    bool public hmfOk;
    bool public deltaC13Ok;

    // ─────────────────────────── Eventos ───────────────────────────
    event BatchSubmitted(string batchName, uint32 kg, address indexed coop);
    event LabResultsVerified(
        uint16 humidityX10,
        uint16 hmfX10,
        int256 deltaC13X10,
        bool humidityOk,
        bool hmfOk,
        bool deltaC13Ok
    );
    event CertificateIssued(string batchName, bytes32 reportHash, bytes32 labSignature, uint64 timestamp);
    event BatchRejected(string batchName, string failedRule, bytes32 reportHash);
    event PurchaseConfirmed(address indexed buyer, string batchName, uint32 kg);

    constructor(address coop_, address lab_, address buyer_) {
        require(coop_ != address(0) && lab_ != address(0) && buyer_ != address(0), "Actores invalidos");
        coop  = coop_;
        lab   = lab_;
        buyer = buyer_;
    }

    // ───────────────── Paso 1: la cooperativa registra el lote ─────────────────
    function submitBatch(string calldata name_, uint32 kg_) external {
        require(msg.sender == coop, "Solo la COOPERATIVA puede registrar el lote");
        require(bytes(name_).length > 0, "El nombre del lote no puede estar vacio");
        require(kg_ > 0, "La cantidad debe ser mayor a cero");
        require(bytes(batchName).length == 0, "El lote ya fue registrado");

        batchName = name_;
        batchKg = kg_;
        state = State.PendingAnalysis;

        emit BatchSubmitted(name_, kg_, msg.sender);
    }

    // ──────────────── Pasos 2 y 3: análisis y dictamen inmutable ────────────────
    function submitLabResults(
        uint16 humidityX10_,
        uint16 hmfX10_,
        int256 deltaC13X10_,
        bytes32 reportHash_,
        bytes32 labSignature_,
        uint64 timestamp_
    ) external {
        require(msg.sender == lab, "Solo el LABORATORIO puede certificar el lote");
        require(state == State.PendingAnalysis, "El lote no esta pendiente de analisis");
        require(reportHash_ != bytes32(0), "Falta la huella del informe");
        require(timestamp_ > 0, "Timestamp invalido");

        results = LabResults(humidityX10_, hmfX10_, deltaC13X10_, reportHash_, labSignature_, timestamp_);

        humidityOk = humidityX10_ <= MAX_HUMIDITY_X10;
        hmfOk      = hmfX10_ <= MAX_HMF_X10;
        deltaC13Ok = deltaC13X10_ <= MAX_DELTA_C13_X10;

        emit LabResultsVerified(humidityX10_, hmfX10_, deltaC13X10_, humidityOk, hmfOk, deltaC13Ok);

        if (humidityOk && hmfOk && deltaC13Ok) {
            state = State.Certified;
            emit CertificateIssued(batchName, reportHash_, labSignature_, timestamp_);
        } else {
            state = State.Rejected;
            emit BatchRejected(batchName, _failedRule(humidityOk, hmfOk, deltaC13Ok), reportHash_);
        }
    }

    // ───────────────── Paso 4: el comprador acepta el lote ─────────────────
    function acceptBatch() external {
        require(msg.sender == buyer, "Solo el COMPRADOR puede aceptar el lote");
        require(state == State.Certified, "El lote no esta certificado");
        require(!purchased, "El lote ya fue comprado");

        purchased = true;
        emit PurchaseConfirmed(msg.sender, batchName, batchKg);
    }

    function _failedRule(bool hOk, bool mOk, bool dOk) internal pure returns (string memory) {
        if (!hOk) return "Humedad > 20.0 %";
        if (!mOk) return "HMF > 40.0 mg/kg";
        if (!dOk) return "delta13C > -24.5 por mil";
        return "";
    }
}
`;
