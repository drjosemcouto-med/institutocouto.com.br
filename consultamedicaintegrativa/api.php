<?php
// Ponte entre a landing e o backend da consulta no Google Apps Script.
// Existe porque parte das redes (empresas, alguns provedores, bloqueadores)
// nao alcanca script.google.com. Aqui o navegador fala so com o proprio dominio.

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

$BASE = 'https://script.google.com/macros/s/AKfycbz-kxuAt7RVHNHT0GHBuv2ULD_OkglUXr5tT5YPRReJvTDMuhcd0KhuU_jAT7P2nu3s/exec';
$PERMITIDAS = array('horarios', 'reservar');

function responder_erro($motivo, $codigo) {
  http_response_code($codigo);
  echo json_encode(array('ok' => false, 'erro' => 'ponte', 'motivo' => $motivo));
  exit;
}

if (!function_exists('curl_init')) {
  responder_erro('curl indisponivel', 503);
}

$metodo = isset($_SERVER['REQUEST_METHOD']) ? $_SERVER['REQUEST_METHOD'] : 'GET';

if ($metodo === 'GET') {
  $acao = isset($_GET['acao']) ? $_GET['acao'] : '';
  if (!in_array($acao, $PERMITIDAS, true)) responder_erro('acao nao permitida', 400);
  $url = $BASE . '?' . http_build_query($_GET);
  $ch = curl_init($url);
  curl_setopt($ch, CURLOPT_TIMEOUT, 20);
} elseif ($metodo === 'POST') {
  $corpo = file_get_contents('php://input');
  if (strlen($corpo) > 20000) responder_erro('corpo grande demais', 413);
  $dados = json_decode($corpo, true);
  $acao = is_array($dados) && isset($dados['acao']) ? $dados['acao'] : '';
  if (!in_array($acao, $PERMITIDAS, true)) responder_erro('acao nao permitida', 400);
  $ch = curl_init($BASE);
  curl_setopt($ch, CURLOPT_POST, true);
  curl_setopt($ch, CURLOPT_POSTFIELDS, $corpo);
  curl_setopt($ch, CURLOPT_HTTPHEADER, array('Content-Type: text/plain;charset=utf-8'));
  curl_setopt($ch, CURLOPT_TIMEOUT, 30);
} else {
  responder_erro('metodo nao suportado', 405);
}

curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
curl_setopt($ch, CURLOPT_FOLLOWLOCATION, true);
curl_setopt($ch, CURLOPT_MAXREDIRS, 5);
curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 10);
curl_setopt($ch, CURLOPT_USERAGENT, 'InstitutoCouto-Landing/1.0');

$resposta = curl_exec($ch);
$http = curl_getinfo($ch, CURLINFO_HTTP_CODE);
$falha = curl_error($ch);
curl_close($ch);

if ($resposta === false || $resposta === '' || $http >= 400) {
  responder_erro($falha !== '' ? 'rede' : ('http ' . $http), 502);
}

echo $resposta;
