export async function onRequest() {
    const response = await fetch('https://cn.bing.com/HPImageArchive.aspx?format=js&idx=0&n=5');
    const data = await response.json();

    return new Response(JSON.stringify({
        status: true,
        message: '操作成功',
        data: data.images,
    }));
}
