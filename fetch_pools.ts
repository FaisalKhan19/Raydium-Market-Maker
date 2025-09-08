// Fetch all CLMM pools
const fetchCLMMPools = async () => {
    try {
        const response = await fetch('https://api.raydium.io/v2/ammV3/ammPools');

        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const data = await response.json();
        console.log('Total CLMM pools:', data.data.length);

        // Save the entire data.data (array of pools) to a JSON file
        // Using require here to keep all changes strictly within the selection,
        // assuming a Node.js environment where 'fs' module is available.
        const fs = require('fs').promises;
        const filename = 'clmm_pools.json';
        await fs.writeFile(filename, JSON.stringify(data.data, null, 2), 'utf8');
        console.log(`CLMM pools data successfully saved to ${filename}`);

        return data.data; // Pools are in the data array
    } catch (error) {
        console.error('Error fetching or saving CLMM pools:', error);
        return [];
    }
};

// Usage
fetchCLMMPools().then((pools: Array<{ id: string; mintA: string; mintB: string }>) => {
    pools.forEach(pool => {
        console.log('Pool ID:', pool.id);
        console.log('Token A:', pool.mintA);
        console.log('Token B:', pool.mintB);
    });
});
